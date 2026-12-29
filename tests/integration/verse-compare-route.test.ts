import { resolvedPassage } from "../helpers/scripture-fixtures";

const mocks = vi.hoisted(() => ({ resolve: vi.fn(), limit: vi.fn(), count: vi.fn(), adjacent: vi.fn(), usage: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { bibleVerse: { count: mocks.count, findFirst: mocks.adjacent } } }));
vi.mock("@/lib/bible-provider", () => ({ resolvePassageFromBible: mocks.resolve }));
vi.mock("@/lib/scripture-rate-limit", () => ({ consumeDbsReadRateLimit: mocks.limit }));
vi.mock("@/lib/request-context", () => ({ getRequestId: async () => "compare-test" }));
vi.mock("@/lib/usage-tracking", () => ({ trackUsageSuccess: mocks.usage }));

import { POST } from "@/app/api/verse-compare/route";
import { BibleProviderError } from "@/lib/bible-provider-error";

const post = (body: unknown) => POST(new Request("http://localhost/api/verse-compare", { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset());
  mocks.limit.mockResolvedValue({ allowed: true });
  mocks.count.mockResolvedValue(10000);
  mocks.adjacent.mockResolvedValue(null);
  mocks.resolve.mockImplementation(({ translation }: { translation: string }) => resolvedPassage(translation));
});

describe("verse comparison backward compatibility", () => {
  it("preserves the exact legacy left/right payloads and adds columns", async () => {
    const response = await post({ reference: "John 3:16", leftTranslation: "web", rightTranslation: "kjv" });
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.left).toEqual({ translation: "web", translationName: resolvedPassage().translationName,
      source: resolvedPassage().source, verses: [{ verse: 16, paragraph: 1, text: "For God so loved the world." }] });
    expect(payload.right.translation).toBe("kjv");
    expect(payload.columns).toEqual([payload.left, payload.right]);
    expect(payload).toMatchObject({ reference: "John 3:16", previousReference: null, nextReference: null });
    expect(JSON.stringify(payload)).not.toContain("Unselected chapter text");
    expect(mocks.limit).not.toHaveBeenCalled();
  });
  it("keeps NASB and KJV defaults for legacy callers", async () => {
    const response = await post({ reference: "John 3:16" });
    expect(response.status).toBe(200);
    expect((await response.json()).columns.map((column: { translation: string }) => column.translation)).toEqual(["dbs:ENGNASB", "kjv"]);
    expect(mocks.limit).toHaveBeenCalledTimes(1);
  });
  it("still returns 404 when either legacy side cannot resolve", async () => {
    mocks.resolve.mockResolvedValueOnce(resolvedPassage()).mockResolvedValueOnce({ ok: false, reason: "not_found", message: "UGNT only includes New Testament books." });
    const response = await post({ reference: "Genesis 1:1", leftTranslation: "web", rightTranslation: "ugnt" });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "UGNT only includes New Testament books." });
  });
  it("keeps cumulative ESV enforcement for legacy requests, including the same edition twice", async () => {
    mocks.resolve.mockResolvedValue(resolvedPassage("esv", 300));
    const response = await post({ reference: "John 3", leftTranslation: "esv", rightTranslation: "esv" });
    expect(response.status).toBe(400);
    expect(await response.json()).toHaveProperty("provider", "esv");
  });
  it("preserves legacy provider error statuses", async () => {
    mocks.resolve.mockRejectedValue(new BibleProviderError("private detail", "esv", "unavailable"));
    expect((await post({ reference: "John 3:16", leftTranslation: "esv", rightTranslation: "web" })).status).toBe(503);
  });
});

describe("parallel translation comparison", () => {
  const editions = ["web", "kjv", "asv", "esv", "ugnt", "dbs:ENGNASB"];
  it.each([3, 4, 5, 6])("returns %i ordered parallel columns with legacy aliases and edition metadata", async (size) => {
    const translations = editions.slice(0, size);
    const response = await post({ reference: "John 3:16", translations });
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.columns.map((column: { translation: string }) => column.translation)).toEqual(translations);
    expect(payload.left).toEqual(payload.columns[0]);
    expect(payload.right).toEqual(payload.columns[1]);
    expect(payload.columns.every((column: { source: unknown }) => Boolean(column.source))).toBe(true);
  });
  it("deduplicates translations in their original order and gives the array precedence", async () => {
    const response = await post({ reference: "John 3:16", translations: ["asv", "web", "asv", "kjv"], leftTranslation: "esv", rightTranslation: "dbs:ENGNASB" });
    expect((await response.json()).columns.map((column: { translation: string }) => column.translation)).toEqual(["asv", "web", "kjv"]);
    expect(mocks.resolve).toHaveBeenCalledTimes(3);
    expect(mocks.limit).not.toHaveBeenCalled();
  });
  it.each([["web", "web"], ["web"], [...editions, "uhb"], ["web", "unknown"]])("rejects invalid translation arrays %j", async (...translations) => {
    expect((await post({ reference: "John 3:16", translations })).status).toBe(400);
    expect(mocks.resolve).not.toHaveBeenCalled();
  });
  it("returns an unavailable original-language column without discarding the other editions", async () => {
    mocks.resolve.mockImplementation(({ translation }: { translation: string }) => translation === "ugnt"
      ? { ok: false, reason: "not_found", message: "UGNT only includes New Testament books." } : resolvedPassage(translation));
    const response = await post({ reference: "Genesis 1:1", translations: ["ugnt", "web", "kjv"] });
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.columns[0]).toMatchObject({ translation: "ugnt", verses: [], unavailableReason: "UGNT only includes New Testament books." });
    expect(payload.left).toEqual(payload.columns[0]);
    expect(payload.columns[1].verses).toHaveLength(1);
  });
  it("omits over-budget ESV text in the fourth column while retaining the rest", async () => {
    mocks.count.mockResolvedValue(1);
    const response = await post({ reference: "John 3:16", translations: ["web", "kjv", "asv", "esv"] });
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.columns[3]).toMatchObject({ translation: "esv", verses: [], source: { provider: "esv" }, unavailableReason: expect.any(String) });
    expect(payload.columns[0].verses).toHaveLength(1);
    expect(mocks.count).toHaveBeenCalledWith({ where: { translation: "web", bookOrder: 43 } });
  });
  it("checks every provider-resolved ESV column against the same global budget", async () => {
    mocks.resolve.mockImplementation(({ translation }: { translation: string }) => translation === "esv"
      ? resolvedPassage("esv", 450) : translation === "dbs:ESVALIAS" ? resolvedPassage("esv", 1) : resolvedPassage(translation));
    const response = await post({ reference: "John 3", translations: ["web", "esv", "dbs:ESVALIAS"] });
    const payload = await response.json();
    expect(payload.columns[1].verses).toHaveLength(450);
    expect(payload.columns[2]).toMatchObject({ verses: [], unavailableReason: expect.any(String) });
  });
  it("rate-limits DBS even in the sixth column before fetching any passage", async () => {
    mocks.limit.mockResolvedValue({ allowed: false, retryAfterSeconds: 19 });
    const response = await post({ reference: "John 3:16", translations: editions });
    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("19");
    expect(mocks.limit).toHaveBeenCalledTimes(1);
    expect(mocks.resolve).not.toHaveBeenCalled();
  });
  it("isolates provider outages with public errors but returns 503 for a database outage", async () => {
    mocks.resolve.mockImplementation(({ translation }: { translation: string }) => translation === "esv"
      ? Promise.reject(new BibleProviderError("private provider detail", "esv", "unavailable")) : resolvedPassage(translation));
    const response = await post({ reference: "John 3:16", translations: ["web", "esv", "kjv"] });
    const payload = await response.json();
    expect(response.status).toBe(200);
    expect(payload.columns[1]).toMatchObject({ verses: [], unavailableReason: expect.any(String) });
    expect(JSON.stringify(payload)).not.toContain("private provider detail");
    mocks.resolve.mockRejectedValue({ code: "P1001" });
    expect((await post({ reference: "John 3:16", translations: ["web", "kjv"] })).status).toBe(503);
  });
  it("rejects invalid references and malformed JSON with 400", async () => {
    expect((await post({ reference: "hello", translations: ["web", "kjv"] })).status).toBe(400);
    expect((await POST(new Request("http://localhost/api/verse-compare", { method: "POST", body: "{" }))).status).toBe(400);
  });
});
