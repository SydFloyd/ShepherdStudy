import { beforeEach, describe, expect, it, vi } from "vitest";
import { createLexiconFixture } from "@/tests/helpers/lexicon-fixture";

const mocks = vi.hoisted(() => ({
  lexicon: {} as ReturnType<typeof createLexiconFixture>, words: vi.fn(), verses: vi.fn()
}));
vi.mock("@/lib/prisma", () => ({ prisma: {
  get bibleLexicon() { return mocks.lexicon; }, bibleWord: { findMany: mocks.words }, bibleVerse: { findMany: mocks.verses }
} }));

import { buildWordAnalyticsPayload } from "@/lib/word-analytics";

const occurrence = (overrides = {}) => ({
  book: "John", bookOrder: 43, chapter: 1, verse: 1, position: 1,
  strong: "G26", lemma: "ἀγάπη", morph: "Gr,N,,,,,NFS,", ...overrides
});

beforeEach(() => {
  mocks.lexicon = createLexiconFixture();
  mocks.words.mockReset(); mocks.verses.mockReset();
  mocks.verses.mockResolvedValue([]);
  mocks.words.mockImplementation(async (args) => args.select?.strong
    ? [occurrence()] : [{ book: "John", chapter: 1, verse: 1, text: "ἀγάπη" }]);
});

describe("word analytics strong normalization", () => {
  it("resolves H430 and H0430 to the same canonical result", async () => {
    mocks.lexicon.findUnique.mockResolvedValue({
      strong: "H430", language: "hebrew", lemma: "אֱלֹהִים", translit: "elohim",
      pronunciation: null, derivation: null, strongsDef: "God, gods", kjvDef: "God"
    });
    mocks.words.mockResolvedValue([occurrence({ book: "Genesis", bookOrder: 1, strong: "H0430", lemma: "אֱלֹהִים", position: 3 })]);
    const direct = await buildWordAnalyticsPayload({ query: "H430" });
    const padded = await buildWordAnalyticsPayload({ query: "H0430" });
    for (const result of [direct, padded]) {
      expect(result?.query.resolvedStrong).toBe("H430");
      expect(result?.query.resolvedLemma).toBe("אֱלֹהִים");
      expect(result?.occurrences.total).toBe(1);
      expect(result?.occurrences.items[0]?.reference).toBe("Genesis 1:1");
    }
  });

  it("post-filters neighboring Strong's codes while accepting padded and multi-code tokens", async () => {
    mocks.words.mockResolvedValue([
      occurrence(), occurrence({ strong: "G260", position: 2 }),
      occurrence({ strong: "G00260", position: 3 }), occurrence({ strong: "G260 G26", position: 4 }),
      occurrence({ strong: "G2600", position: 5 })
    ]);
    const result = await buildWordAnalyticsPayload({ query: "G26" });
    expect(result?.occurrences.items.map((row) => row.position)).toEqual([1, 3, 4]);
    expect(result?.bookStats[0].count).toBe(3);
    expect(result?.morphologyStats).toEqual([{ label: "Noun", count: 3 }]);
  });

  it("resolves the requested code in a multi-code frequency fallback, never the first neighboring code", async () => {
    mocks.lexicon.findUnique.mockResolvedValue(null);
    mocks.words.mockResolvedValueOnce([
      { strong: "G260", lemma: "wrong" }, { strong: "G260 G26", lemma: "ἀγάπη" }
    ]).mockResolvedValueOnce([occurrence({ strong: "G260 G26" })]).mockResolvedValueOnce([]);
    const result = await buildWordAnalyticsPayload({ query: "G26" });
    expect(result?.query).toMatchObject({ resolvedStrong: "G26", resolvedLemma: "ἀγάπη" });
    expect(result?.occurrences.total).toBe(1);
  });

  it("does not resolve a neighboring-only frequency match", async () => {
    mocks.lexicon.findUnique.mockResolvedValue(null);
    mocks.words.mockResolvedValue([{ strong: "G260", lemma: "wrong" }]);
    expect(await buildWordAnalyticsPayload({ query: "G26" })).toBeNull();
    expect(mocks.verses).not.toHaveBeenCalled();
  });
});

describe("word study enrichment", () => {
  it.each([["agape", "G26", "ugnt"], ["logos", "G3056", "ugnt"], ["chesed", "H2617", "uhb"], ["shalom", "H7965", "uhb"], ["shepherd", "H7462", "uhb"]])("resolves %s across both languages", async (query, strong, sourceTranslation) => {
    mocks.words.mockResolvedValue([]);
    const result = await buildWordAnalyticsPayload({ query });
    expect(result?.query).toMatchObject({ resolvedStrong: strong, sourceTranslation });
  });

  it("prefers a direct exact transliteration before gloss matches", async () => {
    const result = await buildWordAnalyticsPayload({ query: "ALPHA" });
    expect(result?.query.resolvedStrong).toBe("G1");
  });

  it("does not arbitrarily resolve an ambiguous English gloss or override a language filter", async () => {
    expect(await buildWordAnalyticsPayload({ query: "grace" })).toBeNull();
    expect(await buildWordAnalyticsPayload({ query: "chesed", sourceTranslation: "ugnt" })).toBeNull();
    expect(await buildWordAnalyticsPayload({ query: "G26", sourceTranslation: "uhb" })).toBeNull();
  });

  it("includes pronunciation and derivation, aggregates parsed morphology, and batches WEB hydration", async () => {
    const rows = [occurrence(), occurrence({ position: 2 }), occurrence({ verse: 2, morph: "Gr,V,IAA3,,S," }),
      occurrence({ book: "Romans", bookOrder: 45, morph: null })];
    mocks.words.mockResolvedValueOnce(rows).mockResolvedValueOnce([
      { book: "John", chapter: 1, verse: 1, text: "ἀγάπη" },
      { book: "John", chapter: 1, verse: 1, text: "θεοῦ" }
    ]);
    mocks.verses.mockResolvedValue([
      { book: "Romans", chapter: 1, verse: 1, text: "Paul, a servant of Jesus Christ," },
      { book: "John", chapter: 1, verse: 1, text: "In the beginning was the Word," }
    ]);
    const result = await buildWordAnalyticsPayload({ query: "G26", book: "all" });
    expect(result?.lexicon).toMatchObject({ pronunciation: "ag-ah-pay", derivation: "from G25" });
    expect(result?.morphologyStats).toEqual([{ label: "Noun", count: 2 }, { label: "Unclassified", count: 1 }, { label: "Verb", count: 1 }]);
    expect(mocks.verses).toHaveBeenCalledExactlyOnceWith({
      where: { translation: "web", OR: [{ book: "John", chapter: 1, verse: 1 }, { book: "John", chapter: 1, verse: 2 }, { book: "Romans", chapter: 1, verse: 1 }] },
      select: { book: true, chapter: true, verse: true, text: true }
    });
    expect(result?.occurrences.items.map((row) => row.englishText)).toEqual(["In the beginning was the Word,", "In the beginning was the Word,", null, "Paul, a servant of Jesus Christ,"]);
    expect(result?.occurrences.items[0]).toMatchObject({ previewWords: ["ἀγάπη", "θεοῦ"], chapterPath: expect.stringContaining("ugnt"), readHref: expect.stringContaining("web") });
    for (const item of result!.occurrences.items) {
      expect(new URL(item.compareHref, "http://local").searchParams.get("ref")).toBe(item.reference);
      expect(new URL(item.wordLensHref, "http://local").searchParams.get("ref")).toBe(item.reference);
      expect(new URL(item.studyHref, "http://local").searchParams.get("ref")).toBe(item.reference);
    }
  });

  it("aggregates Hebrew morphology using the Hebrew parser", async () => {
    mocks.words.mockResolvedValueOnce([occurrence({ book: "Psalms", strong: "H2617", morph: "He,Ncmsb" }), occurrence({ book: "Psalms", strong: "H2617", morph: "He,Vqp3ms" })]).mockResolvedValueOnce([]);
    expect((await buildWordAnalyticsPayload({ query: "H2617" }))?.morphologyStats).toEqual([{ label: "Noun", count: 1 }, { label: "Verb", count: 1 }]);
  });

  it("hydrates only the selected book and page while retaining whole-corpus counts", async () => {
    mocks.words.mockResolvedValueOnce([
      ...Array.from({ length: 12 }, (_, index) => occurrence({ verse: index + 1 })),
      occurrence({ book: "Romans", bookOrder: 45 })
    ]).mockResolvedValueOnce([]);
    const result = await buildWordAnalyticsPayload({ query: "G26", book: "John", page: 2, pageSize: 10 });
    expect(result?.occurrences.items.map((row) => row.verse)).toEqual([11, 12]);
    expect(result?.bookStats).toHaveLength(2);
    expect(result?.morphologyStats).toEqual([{ label: "Noun", count: 13 }]);
    expect(mocks.verses.mock.calls[0][0].where.OR).toHaveLength(2);
  });
});
