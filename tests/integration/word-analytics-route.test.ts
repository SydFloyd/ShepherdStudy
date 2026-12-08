import { beforeEach, describe, expect, it, vi } from "vitest";
import { createLexiconFixture } from "@/tests/helpers/lexicon-fixture";

const mocks = vi.hoisted(() => ({
  lexicon: {} as ReturnType<typeof createLexiconFixture>, words: vi.fn(), verses: vi.fn(),
  consumeQuota: vi.fn(), capture: vi.fn(), log: vi.fn()
}));
vi.mock("@/lib/prisma", () => ({ prisma: {
  get bibleLexicon() { return mocks.lexicon; }, bibleWord: { findMany: mocks.words }, bibleVerse: { findMany: mocks.verses }
} }));
vi.mock("@/lib/quota", () => ({ consumeQuota: mocks.consumeQuota }));
vi.mock("@/lib/request-context", () => ({ getRequestId: async () => "lexicon-test" }));
vi.mock("@/lib/logger", () => ({ getRequestMeta: (input: unknown) => input, logEvent: mocks.log }));
vi.mock("@/lib/sentry", () => ({ captureServerException: mocks.capture }));

import { GET, POST } from "@/app/api/word-analytics/route";

const get = (params: Record<string, string | undefined> = {}) => GET(new Request(`http://localhost/api/word-analytics?${new URLSearchParams(Object.entries({ mode: "lexicon", ...params }).filter((entry): entry is [string, string] => entry[1] !== undefined))}`));
const post = (body: unknown = { query: "G26" }) => POST(new Request("http://localhost/api/word-analytics", {
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
}));
const rows = [
  ...Array.from({ length: 12 }, (_, index) => ({ book: "John", bookOrder: 43, chapter: 1, verse: index + 1, position: 1, lemma: "ἀγάπη", strong: "G26", morph: "Gr,N,,,,,NFS," })),
  { book: "Romans", bookOrder: 45, chapter: 1, verse: 1, position: 1, lemma: "ἀγάπη", strong: "G26", morph: "Gr,N,,,,,NFS," }
];
rows.splice(1, 0, { ...rows[0], position: 2 });

beforeEach(() => {
  mocks.lexicon = createLexiconFixture();
  mocks.words.mockReset(); mocks.verses.mockReset(); mocks.capture.mockReset();
  mocks.consumeQuota.mockReset();
  // A depleted AI allowance must have no effect on these local lookups.
  mocks.consumeQuota.mockResolvedValue({ allowed: false, reason: "daily_limit" });
  mocks.words.mockImplementation(async (args) => args.select?.strong ? rows : []);
  mocks.verses.mockImplementation(async ({ where }) => [...where.OR].reverse().map((verse: { book: string; chapter: number; verse: number }) => ({ ...verse, text: `WEB: ${verse.book} ${verse.chapter}:${verse.verse}` })));
});

afterEach(() => { expect(mocks.consumeQuota).not.toHaveBeenCalled(); });

describe("GET local lexicon search", () => {
  it("returns ranked English, transliteration, lemma, and Strong's matches without AI", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    for (const [q, strong] of [["G26", "G26"], ["agape", "G26"], ["logos", "G3056"], ["chesed", "H2617"], ["shepherd", "H7462"], ["חֶסֶד", "H2617"]]) {
      const response = await get({ q });
      expect(response.status).toBe(200);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect((await response.json()).items[0].strong).toBe(strong);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(mocks.words).not.toHaveBeenCalled();
    expect(mocks.verses).not.toHaveBeenCalled();
  });

  it("paginates an ambiguous English search and filters the language", async () => {
    const first = await (await get({ q: "grace", pageSize: "1" })).json();
    const second = await (await get({ q: "grace", pageSize: "1", page: "2" })).json();
    expect(first).toMatchObject({ query: "grace", language: "all", page: 1, pageSize: 1, total: 2, totalPages: 2 });
    expect(second.items[0].strong).not.toBe(first.items[0].strong);
    const filtered = await (await get({ q: "kindness", language: "hebrew" })).json();
    expect(filtered.total).toBe(1);
    expect(filtered.items[0]).toMatchObject({ strong: "H2617", language: "hebrew", pronunciation: "kheh-sed", derivation: "from H2616" });
  });

  it("supports browsing with no query and returns an empty result for unknown terms", async () => {
    expect((await (await get({ language: "hebrew", pageSize: "2", page: "2" })).json()).items).toHaveLength(1);
    expect(await (await get({ q: "zzzzzz" })).json()).toMatchObject({ total: 0, items: [] });
  });

  it.each([{ language: "latin" }, { mode: "other" }, { page: "0" }, { page: "1.5" }, { pageSize: "101" }, { pageSize: "0" }, { q: "x".repeat(121) }, { extra: "1" }])("rejects invalid GET input %j before querying", async (params) => {
    expect((await get(params)).status).toBe(400);
    expect(mocks.lexicon.findMany).not.toHaveBeenCalled();
    expect(mocks.lexicon.count).not.toHaveBeenCalled();
  });

  it("rejects duplicated query parameters", async () => {
    expect((await GET(new Request("http://localhost/api/word-analytics?mode=lexicon&q=love&q=mercy"))).status).toBe(400);
  });
});

describe("POST local word analytics", () => {
  it("preserves existing fields, adds rich metadata and Scripture links, and batches only the current page", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const response = await post({ query: "G26", book: "John", page: 1, pageSize: 10 });
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload).toMatchObject({
      query: { input: "G26", resolvedStrong: "G26", resolvedLemma: "ἀγάπη", sourceTranslation: "ugnt" },
      lexicon: { lemma: "ἀγάπη", translit: "agápē", pronunciation: "ag-ah-pay", derivation: "from G25", strongsDef: "love, affection", kjvDef: "charity, love" },
      bookStats: [{ book: "John", count: 13 }, { book: "Romans", count: 1 }],
      morphologyStats: [{ label: "Noun", count: 14 }],
      occurrences: { book: "John", page: 1, pageSize: 10, total: 13 }
    });
    expect(payload.occurrences.items).toHaveLength(10);
    expect(payload.occurrences.items[0]).toMatchObject({ reference: "John 1:1", chapter: 1, verse: 1, position: 1, previewWords: [], chapterPath: expect.any(String), englishText: "WEB: John 1:1", readHref: expect.stringContaining("web"), compareHref: "/compare?ref=John%201%3A1", wordLensHref: "/word-lens?ref=John%201%3A1", studyHref: "/study?ref=John%201%3A1" });
    expect(payload.occurrences.items[1].englishText).toBe("WEB: John 1:1");
    expect(mocks.verses).toHaveBeenCalledTimes(1);
    const scope = mocks.verses.mock.calls[0][0].where;
    expect(scope.translation).toBe("web");
    expect(scope.OR).toHaveLength(9);
    expect(scope.OR.every((item: { book: string }) => item.book === "John")).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(payload).not.toHaveProperty("quota");
  });

  it("resolves transliterations from either corpus and preserves first-book behavior for older clients", async () => {
    expect((await (await post({ query: "agape" })).json()).occurrences.book).toBe("John");
    mocks.words.mockResolvedValue([]);
    expect(await (await post({ query: "chesed" })).json()).toMatchObject({ query: { resolvedStrong: "H2617", sourceTranslation: "uhb" } });
  });

  it("supports the all-books filter, missing English text, and an empty page without extra hydration", async () => {
    mocks.verses.mockResolvedValue([]);
    const payload = await (await post({ query: "G26", book: "all" })).json();
    expect(payload.occurrences.book).toBeNull();
    expect(payload.occurrences.total).toBe(14);
    expect(payload.occurrences.items.every((item: { englishText: unknown }) => item.englishText === null)).toBe(true);
    mocks.verses.mockClear();
    const empty = await (await post({ query: "G26", page: 99 })).json();
    expect(empty.occurrences.items).toEqual([]);
    expect(mocks.verses).not.toHaveBeenCalled();
  });

  it("returns a safe 404 for unknown or ambiguous roots", async () => {
    for (const query of ["G9999", "grace"]) {
      mocks.words.mockResolvedValue([]);
      expect((await post({ query })).status).toBe(404);
    }
  });

  it.each([{}, { query: "" }, { query: "x".repeat(121) }, { query: "G26", page: 0 }, { query: "G26", sourceTranslation: "web" }])("rejects invalid POST input %j", async (body) => {
    expect((await post(body)).status).toBe(400);
    expect(mocks.lexicon.findUnique).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON without exposing parser details", async () => {
    const response = await POST(new Request("http://localhost/api/word-analytics", { method: "POST", body: "{broken" }));
    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain("SyntaxError");
  });
});

describe("database failures", () => {
  it.each(["P1001", "P1002", "P2024", "P2028"])("handles %s with 503 for GET and POST without leaking details", async (code) => {
    const error = Object.assign(new Error("secret connection string and stack trace"), { code });
    mocks.lexicon.count.mockRejectedValue(error);
    mocks.lexicon.findUnique.mockRejectedValue(error);
    for (const response of [await get(), await post()]) {
      expect(response.status).toBe(503);
      expect(response.headers.get("Retry-After")).toBe("30");
      expect(await response.text()).not.toMatch(/secret|stack|P100|P202/);
    }
  });

  it("returns 503 if English verse hydration is unavailable", async () => {
    mocks.verses.mockRejectedValue(Object.assign(new Error("private DB host"), { code: "P1001" }));
    const response = await post();
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("private");
  });

  it("returns generic 500 responses for unexpected database errors", async () => {
    mocks.lexicon.count.mockRejectedValue(new Error("private SQL and stack trace"));
    mocks.lexicon.findUnique.mockRejectedValue(new Error("private SQL and stack trace"));
    for (const response of [await get(), await post()]) {
      expect(response.status).toBe(500);
      expect(await response.text()).not.toMatch(/private|SQL|stack/);
    }
    expect(mocks.capture).toHaveBeenCalledTimes(2);
  });
});
