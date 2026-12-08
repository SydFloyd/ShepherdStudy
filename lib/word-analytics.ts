import type { Prisma } from "@prisma/client";

import { normalizeLexiconTransliteration } from "@/lib/lexicon-utils";
import { prisma } from "@/lib/prisma";
import { buildPassagePath } from "@/lib/scripture";
import { extractStrongCandidates, normalizeStrongCode } from "@/lib/strongs";
import { parseMorphFields } from "@/lib/word-lens-deterministic";

type SourceTranslation = "ugnt" | "uhb";
export type LexiconLanguage = "all" | "hebrew" | "greek";

const lexiconSelect = {
  strong: true, language: true, lemma: true, translit: true,
  pronunciation: true, strongsDef: true, kjvDef: true, derivation: true
} satisfies Prisma.BibleLexiconSelect;

export type LexiconEntry = Prisma.BibleLexiconGetPayload<{ select: typeof lexiconSelect }>;
export type LexiconSearchPayload = {
  query: string; language: LexiconLanguage; page: number; pageSize: number;
  total: number; totalPages: number; items: LexiconEntry[];
};

async function transliterationMatches(query: string, language: LexiconLanguage) {
  const normalized = normalizeLexiconTransliteration(query);
  if (!normalized || /[^\p{Script=Latin}\p{M}\s'’ʻ-]/u.test(query)) return [];
  // Only read the two small fields needed for spelling normalization. Definitions
  // remain database-filtered and paginated; the imported dictionary is finite.
  const entries = await prisma.bibleLexicon.findMany({
    where: { ...(language === "all" ? {} : { language }), translit: { not: null } },
    select: { strong: true, translit: true }
  });
  return entries.filter((entry) => normalizeLexiconTransliteration(entry.translit ?? "").includes(normalized));
}

export async function searchLexiconEntries(input: {
  query: string; language?: LexiconLanguage; page?: number; pageSize?: number;
}): Promise<LexiconSearchPayload> {
  const query = input.query.trim();
  const language = input.language ?? "all";
  const page = Math.max(1, Math.trunc(input.page ?? 1));
  const pageSize = Math.max(1, Math.min(100, Math.trunc(input.pageSize ?? 20)));
  const strong = /^[GH]\d{1,6}$/i.test(query) ? normalizeStrongCode(query) : null;
  const normalizedTranslit = normalizeLexiconTransliteration(query);
  const spellingMatches = query ? await transliterationMatches(query, language) : [];
  const exactWhere: Prisma.BibleLexiconWhereInput = {
    ...(language === "all" ? {} : { language }),
    OR: [
      ...(strong ? [{ strong: { equals: strong, mode: "insensitive" as const } }] : []),
      { lemma: { equals: query, mode: "insensitive" } },
      { translit: { equals: query, mode: "insensitive" } },
      { strong: { in: spellingMatches.filter((entry) => normalizeLexiconTransliteration(entry.translit ?? "") === normalizedTranslit).map((entry) => entry.strong) } }
    ]
  };
  const where: Prisma.BibleLexiconWhereInput = {
    ...(language === "all" ? {} : { language }),
    ...(query ? { OR: [
      ...["strong", "lemma", "translit", "kjvDef", "strongsDef"].map((field) => ({ [field]: { contains: query, mode: "insensitive" } })),
      ...(strong ? [{ strong }] : []),
      { strong: { in: spellingMatches.map((entry) => entry.strong) } }
    ] } : {})
  };
  const [exactRows, total] = await Promise.all([
    query ? prisma.bibleLexicon.findMany({ where: exactWhere, select: lexiconSelect }) : Promise.resolve([]),
    prisma.bibleLexicon.count({ where })
  ]);
  function rank(entry: LexiconEntry) {
    if (strong && entry.strong.toUpperCase() === strong) return 0;
    if (entry.translit && normalizedTranslit && normalizeLexiconTransliteration(entry.translit) === normalizedTranslit) return 1;
    return 2;
  }
  exactRows.sort((a, b) => rank(a) - rank(b) || a.strong.localeCompare(b.strong, "en", { numeric: true }));
  const offset = (page - 1) * pageSize;
  const exactPage = exactRows.slice(offset, offset + pageSize);
  const rest = exactPage.length < pageSize ? await prisma.bibleLexicon.findMany({
    where: { AND: [where, { strong: { notIn: exactRows.map((entry) => entry.strong) } }] },
    select: lexiconSelect, orderBy: { strong: "asc" },
    skip: Math.max(0, offset - exactRows.length), take: pageSize - exactPage.length
  }) : [];
  return { query, language, page, pageSize, total, totalPages: Math.ceil(total / pageSize), items: [...exactPage, ...rest] };
}

const GREEK_SCRIPT_RE = /[\u0370-\u03ff\u1f00-\u1fff]/;
const HEBREW_SCRIPT_RE = /[\u0590-\u05ff]/;

function inferSourceFromScript(input: string): SourceTranslation | null {
  if (GREEK_SCRIPT_RE.test(input)) {
    return "ugnt";
  }
  if (HEBREW_SCRIPT_RE.test(input)) {
    return "uhb";
  }
  return null;
}

export function inferSourceTranslation(input: {
  query: string;
  requestedSource?: SourceTranslation | null;
}): SourceTranslation {
  if (input.requestedSource) {
    return input.requestedSource;
  }

  const strongCandidates = extractStrongCandidates(input.query);
  if (strongCandidates[0]?.startsWith("G")) {
    return "ugnt";
  }
  if (strongCandidates[0]?.startsWith("H")) {
    return "uhb";
  }

  const scriptInferred = inferSourceFromScript(input.query);
  if (scriptInferred) {
    return scriptInferred;
  }

  return "ugnt";
}

function normalizeLemma(input: string) {
  return input.trim().replace(/\s+/g, " ");
}

function buildStrongSearchCandidates(strong: string) {
  const normalized = normalizeStrongCode(strong);
  if (!normalized) {
    return [];
  }
  const prefix = normalized.slice(0, 1);
  const digits = normalized.slice(1);
  if (!digits) {
    return [normalized];
  }

  const variants = new Set<string>([
    `${prefix}${digits}`,
    `${prefix}${digits.padStart(4, "0")}`,
    `${prefix}${digits.padStart(5, "0")}`,
    `${prefix}${digits.padStart(6, "0")}`
  ]);
  return Array.from(variants);
}

type CanonicalResolution = {
  resolvedStrong: string;
  resolvedLemma: string;
  sourceTranslation: SourceTranslation;
  source: "lexicon" | "word_frequency";
};

async function resolveCanonicalPair(input: {
  query: string;
  sourceTranslation: SourceTranslation;
  requestedSource?: SourceTranslation | null;
}): Promise<CanonicalResolution | null> {
  const normalizedQuery = input.query.trim();
  const strongToken = /^[GH]\d{1,6}$/i.test(normalizedQuery) ? normalizeStrongCode(normalizedQuery) : null;
  const strongSearchCandidates = strongToken
    ? buildStrongSearchCandidates(strongToken)
    : [];
  const normalizedLemma = normalizeLemma(normalizedQuery);

  if (strongToken) {
    if ((strongToken.startsWith("H") && input.sourceTranslation !== "uhb") ||
        (strongToken.startsWith("G") && input.sourceTranslation !== "ugnt")) return null;
    const lexicon = await prisma.bibleLexicon.findUnique({
      where: { strong: strongToken },
      select: { strong: true, lemma: true }
    });
    if (lexicon?.lemma) {
      return {
        resolvedStrong: lexicon.strong,
        resolvedLemma: lexicon.lemma,
        sourceTranslation: input.sourceTranslation,
        source: "lexicon"
      };
    }
  }

  if (!strongToken && normalizedLemma && inferSourceFromScript(normalizedLemma)) {
    const lexiconByLemma = await prisma.bibleLexicon.findFirst({
      where: {
        lemma: normalizedLemma,
        language: input.sourceTranslation === "ugnt" ? "greek" : "hebrew"
      },
      orderBy: { strong: "asc" },
      select: { strong: true, lemma: true }
    });
    if (lexiconByLemma?.strong && lexiconByLemma.lemma) {
      return {
        resolvedStrong: lexiconByLemma.strong,
        resolvedLemma: lexiconByLemma.lemma,
        sourceTranslation: input.sourceTranslation,
        source: "lexicon"
      };
    }
  }

  if (!strongToken && !inferSourceFromScript(normalizedLemma)) {
    const language = input.requestedSource ? (input.requestedSource === "ugnt" ? "greek" : "hebrew") : "all";
    const exact = await prisma.bibleLexicon.findFirst({
      where: { translit: { equals: normalizedQuery, mode: "insensitive" }, ...(language === "all" ? {} : { language }) },
      orderBy: { strong: "asc" }, select: lexiconSelect
    });
    const matches = exact ? null : await searchLexiconEntries({ query: normalizedQuery, language, pageSize: 2 });
    const entry = exact ?? matches?.items.find((item) => item.translit && normalizeLexiconTransliteration(item.translit) === normalizeLexiconTransliteration(normalizedQuery))
      ?? (matches?.total === 1 ? matches.items[0] : null);
    if (!entry) return null;
    return { resolvedStrong: entry.strong, resolvedLemma: entry.lemma, sourceTranslation: entry.language === "hebrew" ? "uhb" : "ugnt", source: "lexicon" };
  }

  const frequencyRows = await prisma.bibleWord.findMany({
    where: {
      translation: input.sourceTranslation,
      ...(strongToken
        ? {
            OR: strongSearchCandidates.map((candidate) => ({
              strong: { contains: candidate }
            }))
          }
        : {}),
      ...(!strongToken && normalizedLemma ? { lemma: normalizedLemma } : {})
    },
    select: { lemma: true, strong: true },
    take: 5000
  });

  const countByPair = new Map<string, number>();
  for (const row of frequencyRows) {
    if (!row.lemma || !row.strong) {
      continue;
    }
    const normalizedStrongs = extractStrongCandidates(row.strong);
    if (
      strongToken &&
      !normalizedStrongs.some((candidate) => candidate === strongToken)
    ) {
      continue;
    }

    const normalizedStrong =
      strongToken ?? normalizedStrongs[0] ?? normalizeStrongCode(row.strong) ?? null;
    if (!normalizedStrong) {
      continue;
    }

    const pairKey = `${normalizedStrong}::${row.lemma}`;
    countByPair.set(pairKey, (countByPair.get(pairKey) ?? 0) + 1);
  }

  const topPair = Array.from(countByPair.entries()).sort(
    (a, b) => b[1] - a[1]
  )[0];
  if (!topPair) {
    return null;
  }

  const [resolvedStrong, resolvedLemma] = topPair[0].split("::");
  if (!resolvedStrong || !resolvedLemma) {
    return null;
  }

  return {
    resolvedStrong,
    resolvedLemma,
    sourceTranslation: input.sourceTranslation,
    source: "word_frequency"
  };
}

type BookStatAccumulator = {
  book: string;
  bookOrder: number;
  count: number;
  firstChapter: number;
  firstVerse: number;
  lastChapter: number;
  lastVerse: number;
};

function formatReference(book: string, chapter: number, verse: number) {
  return `${book} ${chapter}:${verse}`;
}

export type WordAnalyticsPayload = {
  query: {
    input: string;
    resolvedStrong: string;
    resolvedLemma: string;
    sourceTranslation: SourceTranslation;
  };
  lexicon: {
    lemma: string;
    translit: string | null;
    pronunciation: string | null;
    derivation: string | null;
    strongsDef: string | null;
    kjvDef: string | null;
  };
  bookStats: Array<{
    book: string;
    bookOrder: number;
    count: number;
    firstReference: string;
    lastReference: string;
  }>;
  morphologyStats: Array<{ label: string; count: number }>;
  occurrences: {
    book: string | null;
    page: number;
    pageSize: number;
    total: number;
    items: Array<{
      reference: string;
      chapter: number;
      verse: number;
      position: number;
      previewWords: string[];
      chapterPath: string | null;
      englishText: string | null;
      compareHref: string;
      wordLensHref: string;
      studyHref: string;
      readHref: string | null;
    }>;
  };
};

export async function buildWordAnalyticsPayload(input: {
  query: string;
  sourceTranslation?: SourceTranslation | null;
  book?: string | null;
  page?: number;
  pageSize?: number;
}) {
  const sourceTranslation = inferSourceTranslation({
    query: input.query,
    requestedSource: input.sourceTranslation
  });
  const pageSize = Math.max(10, Math.min(100, input.pageSize ?? 50));
  const page = Math.max(1, input.page ?? 1);
  const canonical = await resolveCanonicalPair({
    query: input.query,
    sourceTranslation,
    requestedSource: input.sourceTranslation
  });

  if (!canonical) {
    return null;
  }

  const [lexicon, candidateRows] = await Promise.all([
    prisma.bibleLexicon.findUnique({
      where: { strong: canonical.resolvedStrong },
      select: {
        lemma: true,
        translit: true,
        pronunciation: true,
        derivation: true,
        strongsDef: true,
        kjvDef: true
      }
    }),
    prisma.bibleWord.findMany({
      where: {
        translation: canonical.sourceTranslation,
        lemma: canonical.resolvedLemma,
        OR: buildStrongSearchCandidates(canonical.resolvedStrong).map(
          (candidate) => ({ strong: { contains: candidate } })
        )
      },
      select: {
        book: true,
        bookOrder: true,
        chapter: true,
        verse: true,
        position: true,
        strong: true,
        morph: true
      },
      orderBy: [
        { bookOrder: "asc" },
        { chapter: "asc" },
        { verse: "asc" },
        { position: "asc" }
      ]
    })
  ]);

  const occurrenceRows = candidateRows.filter((row) =>
    extractStrongCandidates(row.strong).includes(canonical.resolvedStrong)
  );

  const morphologyCounts = new Map<string, number>();
  for (const row of occurrenceRows) {
    const fields = parseMorphFields({ sourceTranslation: canonical.sourceTranslation, morph: row.morph });
    const label = fields.partOfSpeech ? fields.partOfSpeech[0].toUpperCase() + fields.partOfSpeech.slice(1) : "Unclassified";
    morphologyCounts.set(label, (morphologyCounts.get(label) ?? 0) + 1);
  }
  const morphologyStats = Array.from(morphologyCounts, ([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

  const statsByBook = new Map<string, BookStatAccumulator>();
  for (const row of occurrenceRows) {
    const current = statsByBook.get(row.book);
    if (!current) {
      statsByBook.set(row.book, {
        book: row.book,
        bookOrder: row.bookOrder,
        count: 1,
        firstChapter: row.chapter,
        firstVerse: row.verse,
        lastChapter: row.chapter,
        lastVerse: row.verse
      });
      continue;
    }

    current.count += 1;
    if (
      row.chapter < current.firstChapter ||
      (row.chapter === current.firstChapter && row.verse < current.firstVerse)
    ) {
      current.firstChapter = row.chapter;
      current.firstVerse = row.verse;
    }
    if (
      row.chapter > current.lastChapter ||
      (row.chapter === current.lastChapter && row.verse > current.lastVerse)
    ) {
      current.lastChapter = row.chapter;
      current.lastVerse = row.verse;
    }
  }

  const bookStats = Array.from(statsByBook.values())
    .sort((a, b) => a.bookOrder - b.bookOrder)
    .map((item) => ({
      book: item.book,
      bookOrder: item.bookOrder,
      count: item.count,
      firstReference: formatReference(
        item.book,
        item.firstChapter,
        item.firstVerse
      ),
      lastReference: formatReference(item.book, item.lastChapter, item.lastVerse)
    }));

  // Omitted book retains the original API's first-book default; "all" is an
  // additive browse option used by the workspace's All books filter.
  const selectedBook = input.book === "all" ? null :
    input.book && statsByBook.has(input.book) ? input.book : bookStats[0]?.book ?? null;
  const selectedRows = selectedBook
    ? occurrenceRows.filter((row) => row.book === selectedBook)
    : occurrenceRows;
  const total = selectedRows.length;
  const offset = (page - 1) * pageSize;
  const pageRows = selectedRows.slice(offset, offset + pageSize);
  const pageVerseScope = Array.from(
    new Set(pageRows.map((row) => `${row.book}::${row.chapter}::${row.verse}`))
  ).map((key) => {
    const [book, chapterText, verseText] = key.split("::");
    return {
      book,
      chapter: Number(chapterText),
      verse: Number(verseText)
    };
  });

  const [verseWordRows, englishRows] = await Promise.all([
    pageVerseScope.length ? prisma.bibleWord.findMany({
      where: {
        translation: canonical.sourceTranslation,
        OR: pageVerseScope
      },
      orderBy: [
        { bookOrder: "asc" },
        { chapter: "asc" },
        { verse: "asc" },
        { position: "asc" }
      ],
      select: {
        book: true,
        chapter: true,
        verse: true,
        text: true
      }
    }) : Promise.resolve([]),
    pageVerseScope.length ? prisma.bibleVerse.findMany({
      where: { translation: "web", OR: pageVerseScope },
      select: { book: true, chapter: true, verse: true, text: true }
    }) : Promise.resolve([])
  ]);
  const englishByVerse = new Map(englishRows.map((row) => [`${row.book}::${row.chapter}::${row.verse}`, row.text]));

  const wordsByVerse = new Map<string, string[]>();
  for (const row of verseWordRows) {
    const key = `${row.book}::${row.chapter}::${row.verse}`;
    const list = wordsByVerse.get(key) ?? [];
    list.push(row.text);
    wordsByVerse.set(key, list);
  }

  const items = pageRows.map((row) => {
    const reference = formatReference(row.book, row.chapter, row.verse);
    const verseKey = `${row.book}::${row.chapter}::${row.verse}`;
    return {
      reference,
      chapter: row.chapter,
      verse: row.verse,
      position: row.position,
      previewWords: wordsByVerse.get(verseKey) ?? [],
      chapterPath: buildPassagePath(reference, canonical.sourceTranslation),
      readHref: buildPassagePath(reference, "web"),
      englishText: englishByVerse.get(verseKey) ?? null,
      compareHref: `/compare?ref=${encodeURIComponent(reference)}`,
      wordLensHref: `/word-lens?ref=${encodeURIComponent(reference)}`,
      studyHref: `/study?ref=${encodeURIComponent(reference)}`
    };
  });

  const payload: WordAnalyticsPayload = {
    query: {
      input: input.query,
      resolvedStrong: canonical.resolvedStrong,
      resolvedLemma: canonical.resolvedLemma,
      sourceTranslation: canonical.sourceTranslation
    },
    lexicon: {
      lemma: lexicon?.lemma ?? canonical.resolvedLemma,
      translit: lexicon?.translit ?? null,
      pronunciation: lexicon?.pronunciation ?? null,
      derivation: lexicon?.derivation ?? null,
      strongsDef: lexicon?.strongsDef ?? null,
      kjvDef: lexicon?.kjvDef ?? null
    },
    bookStats,
    morphologyStats,
    occurrences: {
      book: selectedBook,
      page,
      pageSize,
      total,
      items
    }
  };

  return payload;
}
