import { z } from "zod";

import { bibleTranslationIdSchema } from "@/lib/bible";
import { parseScriptureReference } from "@/lib/scripture";
import { extractStrongCandidates } from "@/lib/strongs";

export const LOCAL_SEARCH_TRANSLATIONS = ["web", "kjv", "asv"] as const;
export const BOOK_GROUP = { ot: "Old Testament", nt: "New Testament" } as const;
export const BIBLE_SECTIONS = {
  law: { label: "Law", minBookOrder: 1, maxBookOrder: 5 },
  history: { label: "History", minBookOrder: 6, maxBookOrder: 17 },
  poetry: { label: "Poetry & Wisdom", minBookOrder: 18, maxBookOrder: 22 },
  prophets: { label: "Prophets", minBookOrder: 23, maxBookOrder: 39 },
  gospels: { label: "Gospels & Acts", minBookOrder: 40, maxBookOrder: 44 },
  epistles: { label: "Epistles", minBookOrder: 45, maxBookOrder: 65 },
  revelation: { label: "Revelation", minBookOrder: 66, maxBookOrder: 66 }
} as const;

export const SMART_STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "in", "is", "it", "of", "on", "or", "that", "the", "to", "was", "were", "with"
]);

export type BibleSearchTerm = { text: string; quoted: boolean };

function positiveTerms(groups: BibleSearchTerm[][]) {
  return [...new Set(groups.flat().map(({ text }) => text))];
}

export function parseBibleSearchQuery(query: string) {
  const normalized = query.trim().replace(/[“”]/g, '"');
  const reference = parseScriptureReference(normalized);
  if (reference && !/(?:^|\s)OR(?:\s|$)/.test(normalized)) return { mode: "reference" as const, reference, terms: [] };
  if (/^[gh]\d{1,6}$/i.test(normalized)) {
    return { mode: "strong" as const, strong: extractStrongCandidates(normalized)[0], terms: [] };
  }

  const tokens = Array.from(normalized.matchAll(/(-?)"([^"]*)"|[^\s"]+/g), ([token, prefix, phrase]) => {
    if (token === "OR") return { kind: "or" as const, text: "", quoted: false };
    const quoted = phrase !== undefined;
    const excluded = quoted ? prefix === "-" : token.startsWith("-");
    const text = (phrase ?? (excluded ? token.slice(1) : token)).replace(/\s+/g, " ").trim().toLowerCase();
    const kind = excluded ? "exclude" as const : "include" as const;
    return { kind, text, quoted };
  }).filter(({ kind, text }) => kind === "or" || /[\p{L}\p{N}]/u.test(text));

  const includeGroups: BibleSearchTerm[][] = [];
  const excludeTerms: BibleSearchTerm[] = [];
  for (const [index, { kind, ...term }] of tokens.entries()) {
    if (kind === "exclude") excludeTerms.push(term);
    if (kind !== "include") continue;
    if (tokens[index - 1]?.kind === "or" && tokens[index - 2]?.kind === "include") {
      includeGroups[includeGroups.length - 1].push(term);
    } else {
      includeGroups.push([term]);
    }
  }
  return { mode: "text" as const, includeGroups, excludeTerms, terms: positiveTerms(includeGroups) };
}

type ParsedTextSearch = Extract<ReturnType<typeof parseBibleSearchQuery>, { mode: "text" }>;

function isSmartStopWord({ text, quoted }: BibleSearchTerm) {
  return !quoted && SMART_STOP_WORDS.has(text);
}

export function isExactSmartTerm(term: BibleSearchTerm) {
  return term.quoted || isSmartStopWord(term);
}

export function resolveSmartSearchClauses(parsed: ParsedTextSearch) {
  const stopWordGroups = parsed.includeGroups.filter((group) => group.every(isSmartStopWord));
  const hasContent = stopWordGroups.length < parsed.includeGroups.length;
  const includeGroups = hasContent ? parsed.includeGroups.filter((group) => !stopWordGroups.includes(group)) : parsed.includeGroups;
  const terms = positiveTerms(includeGroups);
  const wordFormTerms = positiveTerms(includeGroups.map((group) => group.filter((term) => !isExactSmartTerm(term))));
  return {
    includeGroups,
    excludeTerms: parsed.excludeTerms,
    terms,
    wordFormTerms,
    exactTerms: terms.filter((term) => !wordFormTerms.includes(term)),
    ignoredStopWords: hasContent ? positiveTerms(stopWordGroups) : []
  };
}

export const bibleSearchInputSchema = z.object({
  q: z.string().transform((value) => value.replace(/\p{Cc}/gu, " ").trim())
    .pipe(z.string().min(1).max(160)),
  // Remote editions are accepted only for direct references; full-text search stays local.
  translation: z.union([z.literal("all"), bibleTranslationIdSchema]).default("web"),
  testament: z.enum(["all", "ot", "nt"]).default("all"),
  book: z.string().trim().min(1).max(80).optional(),
  match: z.enum(["smart", "word", "substring"]).default("smart"),
  section: z.enum(["all", "law", "history", "poetry", "prophets", "gospels", "epistles", "revelation"]).default("all"),
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(25)
}).superRefine((input, context) => {
  const query = parseBibleSearchQuery(input.q);
  if (query.mode !== "text") return;
  if (query.includeGroups.length === 0) {
    context.addIssue({ code: "custom", path: ["q"], message: "Include at least one search term or quoted phrase without a leading minus sign." });
  } else if (query.includeGroups.flat().length + query.excludeTerms.length > 8) {
    context.addIssue({ code: "custom", path: ["q"], message: "Use at most 8 search terms or quoted phrases, including exclusions." });
  }
});

export type BibleSearchInput = z.infer<typeof bibleSearchInputSchema>;
export type HighlightSegment = { text: string; highlight: boolean };

// PostgreSQL's English stemmer assigns these related forms different lexemes.
const SMART_WORD_FAMILIES = [
  { forms: ["sin", "sins", "sinned", "sinning", "sinner", "sinners", "sinful"], searchTerms: ["sin", "sinner"] },
  { forms: ["forgive", "forgives", "forgiving", "forgiven", "forgave"], searchTerms: ["forgive", "forgiven", "forgave"] },
  { forms: ["love", "loves", "loved", "loving", "lover", "lovers"], searchTerms: ["love", "lover"] }
];

function smartWordFamily(term: string) {
  return SMART_WORD_FAMILIES.find(({ forms }) => forms.includes(term));
}

export function smartWordSearchTerms(term: string): readonly string[] {
  return smartWordFamily(term)?.searchTerms ?? [term];
}

export function escapeSearchRegex(term: string) {
  return term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function smartWordPattern(term: string) {
  const family = smartWordFamily(term);
  if (family) return family.forms.join("|");

  // Restrict suffixes to alphabetic terms so punctuation and non-English words stay literal.
  const base = term.replace(/([^aeiou])ies$/, "$1y")
    .replace(/(?:sses|shes|ches|xes|zzes)$/, (ending) => ending.slice(0, -2))
    .replace(/^([a-z]{2,}[^siu])s$/, "$1");
  const forms = [term, base, base + "(?:s|es|ed|ing|er|ers|est|ly|ful|ness|less|ment|tion|able)"];
  if (base.endsWith("e")) forms.push(base.slice(0, -1) + "(?:ed|ing|er|ers|est|able)");
  if (/^[bcdfghjklmnpqrstvwz]+[aeiou][bcdfgjklmnpqrstvz]$/.test(base)) {
    forms.push(base + base.slice(-1) + "(?:ed|ing|er|ers|est)");
  }
  if (/[^aeiou]y$/.test(base)) forms.push(base.slice(0, -1) + "(?:ies|ied|ier|iest|ily|iness)");
  return [...new Set(forms)].join("|");
}

/** Render segment.text as React text. */
export function splitHighlightSegments(text: string, terms: readonly string[], options?: {
  mode?: BibleSearchInput["match"];
  wholeWord?: boolean;
  exactTerms?: readonly string[];
}): HighlightSegment[] {
  const mode = options?.mode ?? (options?.wholeWord ? "word" : "substring");
  const alternatives = [...new Set(terms.filter(Boolean))]
    .sort((a, b) => b.length - a.length)
    .map((term) => {
      const literal = escapeSearchRegex(term);
      if (mode !== "smart") return literal;
      const normalized = term.toLowerCase();
      if (/^[a-z]{3,}$/.test(normalized) && !SMART_STOP_WORDS.has(normalized) && !options?.exactTerms?.includes(normalized)) {
        return smartWordPattern(normalized);
      }
      return literal.replace(/\s+/g, "\\s+");
    }).join("|");
  if (!alternatives) return [{ text, highlight: false }];
  const pattern = new RegExp(mode === "substring" ? alternatives : `(?<![\\p{L}\\p{N}])(?:${alternatives})(?![\\p{L}\\p{N}])`, "giu");
  const segments: HighlightSegment[] = [];
  let cursor = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index!;
    if (index > cursor) segments.push({ text: text.slice(cursor, index), highlight: false });
    segments.push({ text: match[0], highlight: true });
    cursor = index + match[0].length;
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), highlight: false });
  return segments.length ? segments : [{ text, highlight: false }];
}
