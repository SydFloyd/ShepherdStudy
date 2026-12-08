import { z } from "zod";

import { bibleTranslationIdSchema } from "@/lib/bible";
import { parseScriptureReference } from "@/lib/scripture";
import { extractStrongCandidates } from "@/lib/strongs";

export const LOCAL_SEARCH_TRANSLATIONS = ["web", "kjv", "asv"] as const;
export const BOOK_GROUP = { ot: "Old Testament", nt: "New Testament" } as const;

export function parseBibleSearchQuery(query: string) {
  const normalized = query.trim().replace(/[“”]/g, '"');
  const reference = parseScriptureReference(normalized);
  if (reference) return { mode: "reference" as const, reference, terms: [] };
  if (/^[gh]\d{1,6}$/i.test(normalized)) {
    return { mode: "strong" as const, strong: extractStrongCandidates(normalized)[0], terms: [] };
  }
  const terms = Array.from(normalized.matchAll(/"([^"]+)"|([^\s"]+)/g))
    .map((match) => (match[1] ?? match[2]).replace(/\s+/g, " ").trim())
    .filter((term) => /[\p{L}\p{N}]/u.test(term));
  return { mode: "text" as const, terms: Array.from(new Set(terms.map((term) => term.toLowerCase()))) };
}

export const bibleSearchInputSchema = z.object({
  q: z.string().transform((value) => value.replace(/\p{Cc}/gu, " ").trim())
    .pipe(z.string().min(1).max(160)),
  // Remote editions are accepted only for direct references; full-text search stays local.
  translation: z.union([z.literal("all"), bibleTranslationIdSchema]).default("web"),
  testament: z.enum(["all", "ot", "nt"]).default("all"),
  book: z.string().trim().min(1).max(80).optional(),
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(25)
}).superRefine((input, context) => {
  const query = parseBibleSearchQuery(input.q);
  if (query.mode === "text" && (query.terms.length < 1 || query.terms.length > 8)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["q"], message: "Use between 1 and 8 search terms or quoted phrases." });
  }
  if (query.mode !== "reference" && input.translation !== "all" &&
    !(LOCAL_SEARCH_TRANSLATIONS as readonly string[]).includes(input.translation)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["translation"], message: "Keyword and Strong’s searches use WEB, KJV, ASV, or all local English editions." });
  }
});

export type BibleSearchInput = z.infer<typeof bibleSearchInputSchema>;
export type HighlightSegment = { text: string; highlight: boolean };

/** Literal matching only. Render segment.text as React text, never as HTML. */
export function splitHighlightSegments(text: string, terms: readonly string[]): HighlightSegment[] {
  const escaped = Array.from(new Set(terms.filter(Boolean)))
    .sort((a, b) => b.length - a.length)
    .map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!escaped.length) return [{ text, highlight: false }];
  const pattern = new RegExp(escaped.join("|"), "giu");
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
