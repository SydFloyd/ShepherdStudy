import { beforeEach, describe, expect, it, vi } from "vitest";

import { normalizeLexiconTransliteration, splitDerivationReferences } from "@/lib/lexicon-utils";
import { inferSourceTranslation, searchLexiconEntries } from "@/lib/word-analytics";
import { createLexiconFixture } from "@/tests/helpers/lexicon-fixture";

const mocks = vi.hoisted(() => ({ lexicon: {} }));
vi.mock("@/lib/prisma", () => ({ prisma: { get bibleLexicon() { return mocks.lexicon; } } }));

beforeEach(() => { mocks.lexicon = createLexiconFixture(); });

describe("inferSourceTranslation", () => {
  it("uses explicit source when provided", () => {
    expect(
      inferSourceTranslation({
        query: "G3056",
        requestedSource: "uhb"
      })
    ).toBe("uhb");
  });

  it("infers greek from strong code", () => {
    expect(
      inferSourceTranslation({
        query: "g30560"
      })
    ).toBe("ugnt");
  });

  it("infers hebrew from strong code", () => {
    expect(
      inferSourceTranslation({
        query: "H7225"
      })
    ).toBe("uhb");
  });

  it("infers greek from lemma script", () => {
    expect(
      inferSourceTranslation({
        query: "λόγος"
      })
    ).toBe("ugnt");
  });

  it("infers hebrew from lemma script", () => {
    expect(
      inferSourceTranslation({
        query: "אֱלֹהִים"
      })
    ).toBe("uhb");
  });

  it("falls back to ugnt when unknown", () => {
    expect(
      inferSourceTranslation({
        query: "word"
      })
    ).toBe("ugnt");
  });
});


describe("lexicon search and browse", () => {
  it.each([
    ["G26", "G26"], ["g0026", "G26"], ["AGAPE", "G26"], ["logos", "G3056"],
    ["ἀγάπη", "G26"], ["חֶסֶד", "H2617"], ["chesed", "H2617"], ["shalom", "H7965"], ["ra'ah", "H7462"]
  ])("ranks exact Strong's, transliteration, or lemma %s ahead of definition and prefix matches", async (query, strong) => {
    const result = await searchLexiconEntries({ query });
    expect(result.items[0]?.strong).toBe(strong);
    expect(result.items[0]).toHaveProperty("pronunciation");
    expect(result.items[0]).toHaveProperty("derivation");
  });

  it.each([["shepherd", "H7462"], ["lovingkindness", "H2617"], ["mercy", "H2617"]])("searches English glosses and definitions: %s", async (query, strong) => {
    expect((await searchLexiconEntries({ query })).items.map((entry) => entry.strong)).toContain(strong);
  });

  it("filters by language before ranking and counting", async () => {
    const greek = await searchLexiconEntries({ query: "kindness", language: "greek" });
    expect(greek.total).toBe(1);
    expect(greek.items[0].strong).toBe("G5485");
    const hebrew = await searchLexiconEntries({ query: "kindness", language: "hebrew" });
    expect(hebrew.total).toBe(1);
    expect(hebrew.items[0].strong).toBe("H2617");
  });

  it("paginates exact matches and remaining definitions without duplicates", async () => {
    const first = await searchLexiconEntries({ query: "logos", pageSize: 1 });
    const second = await searchLexiconEntries({ query: "logos", pageSize: 1, page: 2 });
    expect(first).toMatchObject({ page: 1, pageSize: 1, total: 2, totalPages: 2 });
    expect(first.items[0].strong).toBe("G3056");
    expect(second.items[0].strong).toBe("G1");
    expect((await searchLexiconEntries({ query: "logos", page: 3, pageSize: 1 })).items).toEqual([]);
  });

  it("browses and paginates a language with an empty query", async () => {
    const first = await searchLexiconEntries({ query: "", language: "hebrew", pageSize: 2 });
    const second = await searchLexiconEntries({ query: "", language: "hebrew", pageSize: 2, page: 2 });
    expect(first).toMatchObject({ total: 3, totalPages: 2 });
    expect(first.items).toHaveLength(2);
    expect(second.items).toHaveLength(1);
  });

  it("keeps SQL-like input as a Prisma filter value", async () => {
    expect((await searchLexiconEntries({ query: "'; DROP TABLE BibleLexicon; --" })).items).toEqual([]);
  });
});

describe("derivation root links", () => {
  it("preserves prose and links each complete dictionary ID, including five-digit IDs", () => {
    expect(splitDerivationReferences("from H01234 and G5678; also G12340.")).toEqual([
      { text: "from " }, { text: "H01234", href: "/word-analytics?strong=H1234" },
      { text: " and " }, { text: "G5678", href: "/word-analytics?strong=G5678" },
      { text: "; also " }, { text: "G12340", href: "/word-analytics?strong=G12340" }, { text: "." }
    ]);
  });
  it("avoids links for partial IDs or embedded words", () => {
    expect(splitDerivationReferences("xH1234 H1234567 no roots")).toEqual([{ text: "xH1234 H1234567 no roots" }]);
    expect(splitDerivationReferences("")).toEqual([]);
  });
  it("normalizes dictionary spelling without changing Greek or Hebrew lemmas", () => {
    expect(normalizeLexiconTransliteration("chêçêd")).toBe("chesed");
    expect(normalizeLexiconTransliteration("shâlôwm")).toBe("shalom");
  });
});
