import type { Prisma } from "@prisma/client";

import { resolvedPassage, searchVerse } from "../helpers/scripture-fixtures";

const mocks = vi.hoisted(() => ({ raw: vi.fn(), resolve: vi.fn(), limit: vi.fn(), count: vi.fn(), words: vi.fn(), lexicon: vi.fn(), verses: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { $queryRaw: mocks.raw, bibleVerse: { count: mocks.count, findMany: mocks.verses },
  bibleWord: { findMany: mocks.words }, bibleLexicon: { findUnique: mocks.lexicon } } }));
vi.mock("@/lib/bible-provider", () => ({ resolvePassageFromBible: mocks.resolve }));
vi.mock("@/lib/scripture-rate-limit", () => ({ consumeDbsReadRateLimit: mocks.limit }));

import { GET, POST } from "@/app/api/bible/search/route";
import { BibleProviderError } from "@/lib/bible-provider-error";
import { searchKnowledgeTree } from "@/lib/knowledge-tree";

const get = (params: Record<string, string>) => GET(new Request(`http://localhost/api/bible/search?${new URLSearchParams(params)}`));
const post = (body: unknown) => POST(new Request("http://localhost/api/bible/search", { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset());
  mocks.limit.mockResolvedValue({ allowed: true });
  mocks.count.mockResolvedValue(879);
  mocks.resolve.mockImplementation(({ translation }: { translation: string }) => resolvedPassage(translation));
  mocks.raw.mockImplementation(async (statement) => statement.sql.includes("WITH matched") ? [searchVerse] : [{ book: "John", bookOrder: 43, count: 1 }]);
});

describe("Bible search HTTP route", () => {
  it("supports identical GET and POST keyword searches without AI or remote Bible calls", async () => {
    const params = { q: '"good shepherd"', translation: "all", testament: "nt", book: "John", page: "1", pageSize: "25" };
    const response = await get(params);
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const payload = await response.json();
    expect(payload).toMatchObject({ mode: "text", match: "smart", section: "all", total: 1, page: 1, pageSize: 25,
      hits: [{ reference: "John 10:11", source: { provider: "local" } }] });
    expect(await (await post(params)).json()).toEqual(payload);
    expect(mocks.resolve).not.toHaveBeenCalled();
    expect(mocks.limit).not.toHaveBeenCalled();
  });
  it("binds English full-text terms, skips common words and returns concise neighborhood suggestions", async () => {
    const q = "brother in sin";
    const response = await get({ q });
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload).toMatchObject({ mode: "text", match: "smart", terms: ["brother", "sin"], ignoredStopWords: ["in"] });
    expect(payload.relatedNeighborhoods).toEqual(searchKnowledgeTree(q, 3).map(({ id, label }) => ({ id, label })));
    expect(payload.relatedNeighborhoods).toHaveLength(3);
    const [facets, page] = mocks.raw.mock.calls.map(([statement]) => statement as Prisma.Sql);
    expect(facets.values).toEqual(["web", "brother", "sin", "sinner"]);
    expect(page.values).toEqual([...facets.values, 25, 0]);
    for (const statement of [facets, page]) {
      expect(statement.sql).toContain('to_tsvector(\'english\', "text") @@ plainto_tsquery(\'english\', ?)');
      expect(statement.sql).toContain('@@ (plainto_tsquery(\'english\', ?) || plainto_tsquery(\'english\', ?))');
      expect(statement.sql).not.toMatch(/brother|sinner|strpos/);
    }
  });
  it("preserves quoted phrases, mixed OR groups and exclusions in smart mode", async () => {
    const response = await post({ q: '"brother in sin" in OR brother -sing -"good shepherd"' });
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.terms).toEqual(["brother in sin", "in", "brother"]);
    expect(payload).not.toHaveProperty("ignoredStopWords");
    const [facets] = mocks.raw.mock.calls.map(([statement]) => statement as Prisma.Sql);
    expect(facets.values).toEqual(["web", String.raw`\ybrother\s+in\s+sin\y`, String.raw`\yin\y`, "brother", "sing", String.raw`\ygood\s+shepherd\y`]);
    expect(facets.sql).toContain('("text" ~* ? OR to_tsvector');
    expect(facets.sql).toContain('AND NOT (to_tsvector(\'english\', "text") @@ plainto_tsquery(\'english\', ?)) AND NOT ("text" ~* ?)');
  });
  it("keeps exact stop words for smart searches containing only common words", async () => {
    const response = await get({ q: "in the" });
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.terms).toEqual(["in", "the"]);
    expect(payload).not.toHaveProperty("ignoredStopWords");
    const statement = mocks.raw.mock.calls[0][0] as Prisma.Sql;
    expect(statement.values).toEqual(["web", String.raw`\yin\y`, String.raw`\ythe\y`]);
    expect(statement.sql).toContain('("text" ~* ?) AND ("text" ~* ?)');
  });
  it("returns neighborhoods even when the filtered literal search has no verses", async () => {
    mocks.raw.mockResolvedValue([]);
    expect(await (await get({ q: "brother in sin" })).json()).toMatchObject({
      total: 0, hits: [], relatedNeighborhoods: expect.arrayContaining([{ id: expect.any(String), label: expect.any(String) }])
    });
  });
  it.each([{ q: "" }, { q: "x".repeat(161) }, { q: "one two three four five six seven eight nine" }, { q: "-sheep" },
    { q: "love", pageSize: 51 }, { q: "love", page: "NaN" }, { q: "love", testament: "bad" },
    { q: "love", match: "bad" }, { q: "love", section: "bad" }])("rejects invalid search input %j", async (input) => {
    const response = await post(input);
    expect(response.status).toBe(400);
    expect(mocks.raw).not.toHaveBeenCalled();
    expect(mocks.resolve).not.toHaveBeenCalled();
  });
  it("binds whole-word regex patterns for AND, OR, and excluded terms on both SQL queries", async () => {
    const q = 'shepherd son OR "chief s[o]+n" -"false (prophet|teacher)" -hireling';
    const response = await get({ q, match: "word" });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ mode: "text", match: "word", section: "all", terms: ["shepherd", "son", "chief s[o]+n"] });
    const values = ["web", String.raw`\yshepherd\y`, String.raw`\yson\y`, String.raw`\ychief s\[o\]\+n\y`,
      String.raw`\yfalse \(prophet\|teacher\)\y`, String.raw`\yhireling\y`];
    const [facets, page] = mocks.raw.mock.calls.map(([statement]) => statement as Prisma.Sql);
    expect(facets.values).toEqual(values);
    expect(page.values).toEqual([...values, 25, 0]);
    for (const statement of [facets, page]) {
      expect(statement.sql).toContain('("text" ~* ?) AND ("text" ~* ? OR "text" ~* ?) AND NOT ("text" ~* ?) AND NOT ("text" ~* ?)');
      expect(statement.sql).not.toMatch(/shepherd|chief|prophet|hireling|\\y/);
    }
  });
  it.each([
    { section: "gospels", range: [40, 44], testament: "nt", book: "John", bookOrder: 43, reference: "John 10:11", count: 2 },
    { section: "prophets", range: [23, 39], testament: "ot", book: "Isaiah", bookOrder: 23, reference: "Isaiah 10:11", count: 3 }
  ])("applies $section to totals and pages while retaining the full set of facets", async ({ section, range, testament, book, bookOrder, reference, count }) => {
    const books = [{ book: "Isaiah", bookOrder: 23, count: 3 }, { book: "John", bookOrder: 43, count: 2 }];
    mocks.raw.mockResolvedValueOnce(books).mockResolvedValueOnce([{ ...searchVerse, book, bookOrder }]);
    const response = await post({ q: "love OR charity -hireling", match: "substring", section, testament, book, page: 2, pageSize: 1 });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ mode: "text", match: "substring", section, total: count,
      page: 2, hits: [{ reference }], summary: { ot: 3, nt: 2, books } });
    const [facets, page] = mocks.raw.mock.calls.map(([statement]) => statement as Prisma.Sql);
    expect(facets.sql).not.toContain('"bookOrder" BETWEEN');
    expect(page.sql).toContain('"bookOrder" BETWEEN ? AND ?');
    expect(page.sql).toContain(' AND strpos(lower("text"), lower(?)) = 0');
    expect(facets.values).toEqual(["web", "love", "charity", "hireling"]);
    expect(page.values).toEqual([...facets.values, ...range, bookOrder, 1, 1]);
  });
  it("retains all terms as bound literals for explicit contains text", async () => {
    const response = await get({ q: 'brother in sin -"word%_ pattern"', match: "substring" });
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload).toMatchObject({ match: "substring", terms: ["brother", "in", "sin"] });
    expect(payload).not.toHaveProperty("ignoredStopWords");
    const statement = mocks.raw.mock.calls[0][0] as Prisma.Sql;
    expect(statement.sql).toContain('(strpos(lower("text"), lower(?)) > 0) AND strpos(lower("text"), lower(?)) = 0');
    expect(statement.values).toEqual(["web", "brother", "in", "sin", "word%_ pattern"]);
  });
  it("falls back to local WEB instead of 400 when a keyword search arrives with a remote translation", async () => {
    const response = await get({ q: "shepherd", translation: "dbs:ENGNASB" });
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload).toMatchObject({ mode: "text", total: 1, notice: expect.stringContaining("showing WEB"), hits: [{ translation: "web" }] });
    expect(mocks.resolve).not.toHaveBeenCalled();
    expect(mocks.limit).not.toHaveBeenCalled();
  });
  it("rejects malformed JSON", async () => {
    const response = await POST(new Request("http://localhost/api/bible/search", { method: "POST", body: "{" }));
    expect(response.status).toBe(400);
  });
  it("resolves direct references and does not send unselected chapter text", async () => {
    const response = await get({ q: "John 3:16", translation: "web" });
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload).toMatchObject({ mode: "reference", directReference: { reference: "John 3:16", verses: [{ verse: 16 }] } });
    expect(JSON.stringify(payload)).not.toContain("Unselected chapter text");
  });
  it("returns 404 when the reference cannot be resolved", async () => {
    mocks.resolve.mockResolvedValue({ ok: false, reason: "not_found", message: "Passage not found." });
    expect((await get({ q: "John 999:1" })).status).toBe(404);
  });
  it("enforces the real ESV display budget before sending direct-reference text", async () => {
    mocks.count.mockResolvedValue(1);
    const response = await get({ q: "John 3:16", translation: "esv" });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ provider: "esv" });
    expect(mocks.count).toHaveBeenCalledWith({ where: { translation: "web", bookOrder: 43 } });
    expect(await (await get({ q: "John 3:16", translation: "web" })).json()).toHaveProperty("directReference");
  });
  it("permits an ESV selection within the display budget", async () => {
    expect((await post({ q: "John 3:16", translation: "esv" })).status).toBe(200);
  });
  it("consumes DBS rate limits for direct references and honors Retry-After before resolution", async () => {
    mocks.limit.mockResolvedValueOnce({ allowed: false, retryAfterSeconds: 42 });
    const response = await get({ q: "John 3:16", translation: "dbs:ENGNASB" });
    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("42");
    expect(mocks.resolve).not.toHaveBeenCalled();
    expect((await get({ q: "John 3:16", translation: "dbs:ENGNASB" })).status).toBe(200);
    expect(mocks.limit).toHaveBeenCalledTimes(2);
  });
  it("returns a normalized Strong's card and exact original word count", async () => {
    mocks.lexicon.mockResolvedValue({ lemma: "חֶסֶד", translit: "chesed", strongsDef: "kindness" });
    mocks.words.mockResolvedValue([{ ...searchVerse, strong: "H02617" }, { ...searchVerse, strong: "H26170" }]);
    mocks.verses.mockResolvedValue([searchVerse]);
    const response = await post({ q: "h2617" });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ mode: "strong", strongMatch: { strong: "H2617", lemma: "חֶסֶד", occurrenceCount: 1,
      analyticsHref: "/word-analytics?query=H2617", samples: [{ reference: "John 10:11" }] } });
  });
  it("maps provider errors and database outages without leaking private details", async () => {
    mocks.resolve.mockRejectedValue(new BibleProviderError("private provider detail", "esv", "quota_exhausted", 429, 60));
    const response = await get({ q: "John 3:16", translation: "esv" });
    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("60");
    expect(JSON.stringify(await response.json())).not.toContain("private provider detail");
    mocks.raw.mockRejectedValue({ code: "P1001", message: "private database URL" });
    const outage = await get({ q: "love" });
    expect(outage.status).toBe(503);
    expect(JSON.stringify(await outage.json())).not.toContain("private database URL");
  });
});
