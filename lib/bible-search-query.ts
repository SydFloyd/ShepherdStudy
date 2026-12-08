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

export function parseBibleSearchQuery(query: string) {
  const normalized = query.trim().replace(/[“”]/g, '"');
  const reference = parseScriptureReference(normalized);
  if (reference && !/(?:^|\s)OR(?:\s|$)/.test(normalized)) return { mode: "reference" as const, reference, terms: [] };
  if (/^[gh]\d{1,6}$/i.test(normalized)) {
    return { mode: "strong" as const, strong: extractStrongCandidates(normalized)[0], terms: [] };
  }

  const tokens = Array.from(normalized.matchAll(/(-?)"([^"]*)"|[^\s"]+/g), ([token, prefix, phrase]) => {
    if (token === "OR") return { kind: "or" as const, term: "" };
    const excluded = phrase === undefined ? token.startsWith("-") : prefix === "-";
    const term = (phrase ?? (excluded ? token.slice(1) : token)).replace(/\s+/g, " ").trim().toLowerCase();
    const kind = excluded ? "exclude" as const : "include" as const;
    return { kind, term };
  }).filter(({ kind, term }) => kind === "or" || /[\p{L}\p{N}]/u.test(term));

  const includeGroups: string[][] = [];
  const excludeTerms: string[] = [];
  for (const [index, { kind, term }] of tokens.entries()) {
    if (kind === "exclude") excludeTerms.push(term);
    if (kind !== "include") continue;
    if (tokens[index - 1]?.kind === "or" && tokens[index - 2]?.kind === "include") {
      includeGroups[includeGroups.length - 1].push(term);
    } else {
      includeGroups.push([term]);
    }
  }
  return { mode: "text" as const, includeGroups, excludeTerms, terms: Array.from(new Set(includeGroups.flat())) };
}

export const bibleSearchInputSchema = z.object({
  q: z.string().transform((value) => value.replace(/\p{Cc}/gu, " ").trim())
    .pipe(z.string().min(1).max(160)),
  // Remote editions are accepted only for direct references; full-text search stays local.
  translation: z.union([z.literal("all"), bibleTranslationIdSchema]).default("web"),
  testament: z.enum(["all", "ot", "nt"]).default("all"),
  book: z.string().trim().min(1).max(80).optional(),
  match: z.enum(["substring", "word"]).default("substring"),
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

/** Literal matching only. Render segment.text as React text, never as HTML. */
export function splitHighlightSegments(text: string, terms: readonly string[], options?: { wholeWord?: boolean }): HighlightSegment[] {
  const escaped = Array.from(new Set(terms.filter(Boolean)))
    .sort((a, b) => b.length - a.length)
    .map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!escaped.length) return [{ text, highlight: false }];
  const alternatives = escaped.join("|");
  const pattern = new RegExp(options?.wholeWord ? `(?<![\\p{L}\\p{N}])(?:${alternatives})(?![\\p{L}\\p{N}])` : alternatives, "giu");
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
