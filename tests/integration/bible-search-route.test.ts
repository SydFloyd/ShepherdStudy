import { resolvedPassage, searchVerse } from "../helpers/scripture-fixtures";

const mocks = vi.hoisted(() => ({ raw: vi.fn(), resolve: vi.fn(), limit: vi.fn(), count: vi.fn(), words: vi.fn(), lexicon: vi.fn(), verses: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { $queryRaw: mocks.raw, bibleVerse: { count: mocks.count, findMany: mocks.verses },
  bibleWord: { findMany: mocks.words }, bibleLexicon: { findUnique: mocks.lexicon } } }));
vi.mock("@/lib/bible-provider", () => ({ resolvePassageFromBible: mocks.resolve }));
vi.mock("@/lib/auth-rate-limit", () => ({ consumeDbsReadRateLimit: mocks.limit }));

import { GET, POST } from "@/app/api/bible/search/route";
import { BibleProviderError } from "@/lib/bible-provider-error";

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
    expect(payload).toMatchObject({ mode: "text", total: 1, page: 1, pageSize: 25, hits: [{ reference: "John 10:11", source: { provider: "local" } }] });
    expect(await (await post(params)).json()).toEqual(payload);
    expect(mocks.resolve).not.toHaveBeenCalled();
    expect(mocks.limit).not.toHaveBeenCalled();
  });
  it.each([{ q: "" }, { q: "x".repeat(161) }, { q: "one two three four five six seven eight nine" },
    { q: "love", pageSize: 51 }, { q: "love", page: "NaN" }, { q: "love", testament: "bad" }])("rejects invalid search input %j", async (input) => {
    const response = await post(input);
    expect(response.status).toBe(400);
    expect(mocks.raw).not.toHaveBeenCalled();
    expect(mocks.resolve).not.toHaveBeenCalled();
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
