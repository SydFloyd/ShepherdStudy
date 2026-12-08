import { vi } from "vitest";
import type { LexiconEntry } from "@/lib/word-analytics";

export const lexiconEntries: LexiconEntry[] = [
  { strong: "G1", language: "greek", lemma: "α", translit: "alpha", pronunciation: "al-fah", strongsDef: "Examples include agape, logos, ἀγάπη, and grace.", kjvDef: "first", derivation: null },
  { strong: "G26", language: "greek", lemma: "ἀγάπη", translit: "agápē", pronunciation: "ag-ah-pay", strongsDef: "love, affection", kjvDef: "charity, love", derivation: "from G25" },
  { strong: "G260", language: "greek", lemma: "ἅμα", translit: "hama", pronunciation: null, strongsDef: "together", kjvDef: "together", derivation: null },
  { strong: "G3056", language: "greek", lemma: "λόγος", translit: "lógos", pronunciation: "log-os", strongsDef: "a word", kjvDef: "word", derivation: "from G3004" },
  { strong: "H2617", language: "hebrew", lemma: "חֶסֶד", translit: "chêçêd", pronunciation: "kheh-sed", strongsDef: "kindness, mercy", kjvDef: "lovingkindness, mercy", derivation: "from H2616" },
  { strong: "H7965", language: "hebrew", lemma: "שָׁלוֹם", translit: "shâlôwm", pronunciation: null, strongsDef: "peace", kjvDef: "peace", derivation: null },
  { strong: "H7462", language: "hebrew", lemma: "רָעָה", translit: "râʻâh", pronunciation: null, strongsDef: "to tend a flock", kjvDef: "shepherd", derivation: null },
  { strong: "G5485", language: "greek", lemma: "χάρις", translit: "cháris", pronunciation: null, strongsDef: "grace, kindness", kjvDef: "grace", derivation: null }
];

type Where = Record<string, unknown>;
function satisfies(row: LexiconEntry, where: Where): boolean {
  return Object.entries(where).every(([field, filter]) => {
    if (filter === undefined) return true;
    if (field === "OR") return (filter as Where[]).some((item) => satisfies(row, item));
    if (field === "AND") return (filter as Where[]).every((item) => satisfies(row, item));
    const value = row[field as keyof LexiconEntry];
    if (!filter || typeof filter !== "object") return value === filter;
    const rules = filter as Where;
    const normalize = (text: unknown) => rules.mode === "insensitive" ? String(text).toLowerCase() : String(text);
    return Object.entries(rules).every(([operator, expected]) => {
      if (operator === "mode") return true;
      if (operator === "equals") return normalize(value) === normalize(expected);
      if (operator === "contains") return value !== null && normalize(value).includes(normalize(expected));
      if (operator === "in") return (expected as unknown[]).includes(value);
      if (operator === "notIn") return !(expected as unknown[]).includes(value);
      if (operator === "not") return value !== expected;
      throw new Error(`Unsupported fixture filter: ${operator}`);
    });
  });
}

export function createLexiconFixture() {
  function findRows(args: { where?: Where; skip?: number; take?: number; orderBy?: unknown } = {}) {
    const rows = lexiconEntries.filter((row) => satisfies(row, args.where ?? {}));
    if (args.orderBy) rows.sort((a, b) => a.strong.localeCompare(b.strong));
    return rows.slice(args.skip ?? 0, args.take === undefined ? undefined : (args.skip ?? 0) + args.take);
  }
  return {
    findMany: vi.fn(async (args) => findRows(args)),
    count: vi.fn(async (args) => findRows(args).length),
    findFirst: vi.fn(async (args): Promise<LexiconEntry | null> => findRows(args)[0] ?? null),
    findUnique: vi.fn(async (args): Promise<LexiconEntry | null> => findRows(args)[0] ?? null)
  };
}
