import { Prisma } from "@prisma/client";

import { getBookOrderByName, getLocalBibleVersion, toBibleSourceInfo } from "@/lib/bible";
import type { BibleSourceInfo } from "@/lib/bible";
import { resolveBibleBookCandidates } from "@/lib/bible";
import { resolvePassageFromBible } from "@/lib/bible-provider";
import {
  BIBLE_SECTIONS, LOCAL_SEARCH_TRANSLATIONS, escapeSearchRegex, isExactSmartTerm, parseBibleSearchQuery,
  resolveSmartSearchClauses, smartWordSearchTerms
} from "@/lib/bible-search-query";
import type { BibleSearchInput, BibleSearchTerm } from "@/lib/bible-search-query";
import { ensureKnowledgeTreeLoaded, searchKnowledgeTree } from "@/lib/knowledge-tree";
import type { KnowledgeTreeMatch } from "@/lib/knowledge-tree-contract";
import { prisma } from "@/lib/prisma";
import { buildPassagePath } from "@/lib/scripture";
import { extractStrongCandidates } from "@/lib/strongs";

export { BOOK_GROUP, bibleSearchInputSchema, parseBibleSearchQuery, splitHighlightSegments } from "@/lib/bible-search-query";

type VerseRow = { book: string; bookOrder: number; chapter: number; verse: number; translation: string; text: string };
export type SearchVerseHit = VerseRow & {
  reference: string;
  translationName: string;
  source: BibleSourceInfo;
  chapterPath: string;
  compareHref: string;
  wordLensHref: string;
  studyHref: string;
  matchedTranslations: string[];
};
export type BookSearchCount = { book: string; bookOrder: number; count: number };
export type BibleSearchResponse =
  | { mode: "text"; query: string; terms: string[]; match: BibleSearchInput["match"]; section: BibleSearchInput["section"];
      total: number; page: number; pageSize: number; hits: SearchVerseHit[];
      ignoredStopWords?: string[]; relatedNeighborhoods: Array<Pick<KnowledgeTreeMatch, "id" | "label">>;
      summary: { ot: number; nt: number; books: BookSearchCount[] }; notice?: string }
  | { mode: "reference"; directReference: {
      reference: string; translation: string; translationName: string; source: BibleSourceInfo;
      verses: Array<{ verse: number; paragraph: number; text: string }>;
      chapterPath: string; compareHref: string; wordLensHref: string; studyHref: string;
    } | null; unavailableReason?: string }
  | { mode: "strong"; strongMatch: {
      strong: string; lemma: string | null; transliteration: string | null; definition: string | null;
      occurrenceCount: number; analyticsHref: string; samples: SearchVerseHit[];
    }; notice?: string };

export function bibleSearchLinks(reference: string, translation: string) {
  const params = new URLSearchParams({ ref: reference, translation });
  const translations = Array.from(new Set([translation, "kjv", "web"])).slice(0, 3);
  return {
    chapterPath: buildPassagePath(reference, translation)!,
    compareHref: `/compare?${new URLSearchParams({ ref: reference, translations: translations.join(",") })}`,
    wordLensHref: `/word-lens?${params}`,
    studyHref: `/study?${params}`
  };
}

function verseHit(row: VerseRow, matchedTranslations = [row.translation]): SearchVerseHit {
  const version = getLocalBibleVersion(row.translation)!;
  const reference = `${row.book} ${row.chapter}:${row.verse}`;
  return { ...row, reference, translationName: version.title, source: toBibleSourceInfo(version),
    ...bibleSearchLinks(reference, row.translation), matchedTranslations };
}

function isLocalSearchTranslation(translation: string): translation is (typeof LOCAL_SEARCH_TRANSLATIONS)[number] {
  return (LOCAL_SEARCH_TRANSLATIONS as readonly string[]).includes(translation);
}

function textMatch(term: BibleSearchTerm, match: BibleSearchInput["match"], excluded = false) {
  if (match === "substring") {
    const position = Prisma.sql`strpos(lower("text"), lower(${term.text}))`;
    return excluded ? Prisma.sql`${position} = 0` : Prisma.sql`${position} > 0`;
  }
  if (match === "word" || isExactSmartTerm(term)) {
    const literal = escapeSearchRegex(term.text);
    const pattern = `\\y${match === "smart" ? literal.replace(/\s+/g, "\\s+") : literal}\\y`;
    const condition = Prisma.sql`"text" ~* ${pattern}`;
    return excluded ? Prisma.sql`NOT (${condition})` : condition;
  }
  const queries = smartWordSearchTerms(term.text).map((word) => Prisma.sql`plainto_tsquery('english', ${word})`);
  const tsquery = queries.length === 1 ? queries[0] : Prisma.sql`(${Prisma.join(queries, " || ")})`;
  const condition = Prisma.sql`to_tsvector('english', "text") @@ ${tsquery}`;
  return excluded ? Prisma.sql`NOT (${condition})` : condition;
}

const LOCAL_SEARCH_FALLBACK_NOTICE =
  "Keyword and Strong’s searches run over local public-domain English editions (showing WEB).";

async function searchStrong(strong: string, input: BibleSearchInput): Promise<BibleSearchResponse> {
  const digits = strong.slice(1);
  const prefix = strong[0];
  const variants = Array.from(new Set([strong, ...[4, 5, 6].map((width) => prefix + digits.padStart(width, "0")),
    ...(prefix === "G" ? [prefix + digits.padStart(4, "0") + "0"] : [])]));
  const [lexicon, candidates] = await Promise.all([
    prisma.bibleLexicon.findUnique({ where: { strong } }),
    prisma.bibleWord.findMany({
      where: { translation: prefix === "G" ? "ugnt" : "uhb", OR: variants.map((variant) => ({ strong: { contains: variant, mode: "insensitive" as const } })) },
      select: { strong: true, book: true, bookOrder: true, chapter: true, verse: true },
      orderBy: [{ bookOrder: "asc" }, { chapter: "asc" }, { verse: "asc" }, { position: "asc" }]
    })
  ]);
  // Import formats include padding, Greek variant suffixes, and multiple codes per word.
  // Post-filter tokens to avoid counting G260 as G26.
  const occurrences = candidates.filter((word) => extractStrongCandidates(word.strong).includes(strong));
  const sampleLocations = Array.from(new Map(occurrences.map((word) => [`${word.bookOrder}:${word.chapter}:${word.verse}`, word])).values()).slice(0, 5);
  const fallbackUsed = input.translation !== "all" && !isLocalSearchTranslation(input.translation);
  const sampleTranslation = isLocalSearchTranslation(input.translation) ? input.translation : "web";
  const samples = sampleLocations.length ? await prisma.bibleVerse.findMany({
    where: { translation: sampleTranslation,
      OR: sampleLocations.map(({ bookOrder, chapter, verse }) => ({ bookOrder, chapter, verse })) },
    orderBy: [{ bookOrder: "asc" }, { chapter: "asc" }, { verse: "asc" }]
  }) : [];
  return { mode: "strong", strongMatch: { strong, lemma: lexicon?.lemma ?? null, transliteration: lexicon?.translit ?? null,
    definition: lexicon?.strongsDef ?? null, occurrenceCount: occurrences.length,
    analyticsHref: `/word-analytics?${new URLSearchParams({ query: strong })}`, samples: samples.map((row) => verseHit(row)) },
    ...(fallbackUsed ? { notice: LOCAL_SEARCH_FALLBACK_NOTICE } : {}) };
}

/** Text queries touch only public-domain local editions. No AI or remote full-text lookup. */
export async function searchBible(input: BibleSearchInput): Promise<BibleSearchResponse> {
  const query = parseBibleSearchQuery(input.q);
  if (query.mode === "reference") {
    const passage = await resolvePassageFromBible({ reference: input.q, translation: input.translation === "all" ? "web" : input.translation });
    if (!passage.ok) return { mode: "reference", directReference: null, unavailableReason: passage.message };
    // Return only selected verses; never leak an unbudgeted full chapter in the API.
    return { mode: "reference", directReference: { reference: passage.resolvedReference,
      translation: passage.source.translation, translationName: passage.translationName, source: passage.source,
      verses: passage.selectedVerses.map(({ verse, paragraph, text }) => ({ verse, paragraph, text })),
      ...bibleSearchLinks(passage.resolvedReference, passage.source.translation) } };
  }
  if (query.mode === "strong") return searchStrong(query.strong, input);

  const fallbackUsed = input.translation !== "all" && !isLocalSearchTranslation(input.translation);
  const translations: string[] = input.translation === "all"
    ? [...LOCAL_SEARCH_TRANSLATIONS]
    : [isLocalSearchTranslation(input.translation) ? input.translation : "web"];
  const smart = input.match === "smart" ? resolveSmartSearchClauses(query) : null;
  const clauses = smart ?? query;
  const include = clauses.includeGroups.map((group) => {
    const alternatives = group.map((term) => textMatch(term, input.match));
    return Prisma.sql`(${Prisma.join(alternatives, " OR ")})`;
  });
  const exclude = clauses.excludeTerms.map((term) => textMatch(term, input.match, true));
  const base = Prisma.join([Prisma.sql`"translation" IN (${Prisma.join(translations)})`, ...include, ...exclude], " AND ");
  // Count distinct canonical locations, not translation rows. Facets intentionally retain all
  // books/testaments so a reader can move between filters without losing the other counts.
  const books = await prisma.$queryRaw<BookSearchCount[]>(Prisma.sql`
    SELECT "bookOrder", min("book") AS "book", count(*)::int AS "count"
    FROM (SELECT "bookOrder", "chapter", "verse", min("book") AS "book"
      FROM "BibleVerse" WHERE ${base} GROUP BY "bookOrder", "chapter", "verse") AS locations
    GROUP BY "bookOrder" ORDER BY "count" DESC, "bookOrder" ASC`);
  const bookOrders = input.book ? resolveBibleBookCandidates(input.book).map(getBookOrderByName).filter((order): order is number => order !== null) : null;
  const section = input.section === "all" ? null : BIBLE_SECTIONS[input.section];
  const matchesFilters = (book: BookSearchCount) =>
    (input.testament === "all" || (input.testament === "ot" ? book.bookOrder <= 39 : book.bookOrder >= 40)) &&
    (!section || (book.bookOrder >= section.minBookOrder && book.bookOrder <= section.maxBookOrder)) &&
    (!bookOrders || bookOrders.includes(book.bookOrder));
  const total = books.filter(matchesFilters).reduce((sum, book) => sum + book.count, 0);
  const filters = [base];
  if (input.testament === "ot") filters.push(Prisma.sql`"bookOrder" <= 39`);
  if (input.testament === "nt") filters.push(Prisma.sql`"bookOrder" >= 40`);
  if (section) filters.push(Prisma.sql`"bookOrder" BETWEEN ${section.minBookOrder} AND ${section.maxBookOrder}`);
  if (bookOrders) filters.push(bookOrders.length ? Prisma.sql`"bookOrder" IN (${Prisma.join(bookOrders)})` : Prisma.sql`FALSE`);
  const rows = total ? await prisma.$queryRaw<VerseRow[]>(Prisma.sql`
    WITH matched AS (SELECT "book", "bookOrder", "chapter", "verse", "translation", "text"
      FROM "BibleVerse" WHERE ${Prisma.join(filters, " AND ")}),
    page AS (SELECT "bookOrder", "chapter", "verse" FROM matched
      GROUP BY "bookOrder", "chapter", "verse" ORDER BY "bookOrder", "chapter", "verse"
      LIMIT ${input.pageSize} OFFSET ${(input.page - 1) * input.pageSize})
    SELECT matched.* FROM matched JOIN page USING ("bookOrder", "chapter", "verse")
    ORDER BY "bookOrder", "chapter", "verse", "translation"`) : [];
  const grouped = new Map<string, VerseRow[]>();
  for (const row of rows) {
    const key = `${row.bookOrder}:${row.chapter}:${row.verse}`;
    grouped.set(key, [...(grouped.get(key) ?? []), row]);
  }
  await ensureKnowledgeTreeLoaded();
  return { mode: "text", query: input.q, terms: clauses.terms, match: input.match, section: input.section,
    ...(smart?.ignoredStopWords.length ? { ignoredStopWords: smart.ignoredStopWords } : {}),
    relatedNeighborhoods: searchKnowledgeTree(input.q, 3).map(({ id, label }) => ({ id, label })),
    total, page: input.page, pageSize: input.pageSize,
    hits: Array.from(grouped.values(), (matches) => {
      matches.sort((a, b) => translations.indexOf(a.translation) - translations.indexOf(b.translation));
      return verseHit(matches[0], matches.map((row) => row.translation));
    }),
    summary: { ot: books.filter((book) => book.bookOrder <= 39).reduce((sum, book) => sum + book.count, 0),
      nt: books.filter((book) => book.bookOrder >= 40).reduce((sum, book) => sum + book.count, 0), books },
    ...(fallbackUsed ? { notice: LOCAL_SEARCH_FALLBACK_NOTICE } : {}) };
}
