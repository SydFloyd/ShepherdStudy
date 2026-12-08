const mocks = vi.hoisted(() => ({ findMany: vi.fn(), remote: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { bibleVerse: { findMany: mocks.findMany } } }));
vi.mock("@/lib/bible-provider", () => ({ resolvePassageFromBible: mocks.remote }));

import { GET } from "@/app/api/bible/related/route";
import { getLeafMemberReferences, getVerseSemanticProfile } from "@/lib/semantic-neighbors";
import type { RelatedVersesResponse, LeafVersesResponse } from "@/lib/semantic-contract";

const get = (params: Record<string, string | undefined> = {}) => GET(new Request(`http://localhost/api/bible/related?${new URLSearchParams(Object.entries(params).flatMap(([key, value]) => value === undefined ? [] : [[key, value]]))}`));

beforeEach(() => {
  mocks.findMany.mockReset();
  mocks.remote.mockReset();
  mocks.findMany.mockImplementation(async ({ where }: { where: { OR: Array<{ book: string; chapter: number; verse: number }> } }) =>
    [...where.OR].reverse().map((verse) => ({ ...verse, text: `Local Scripture: ${verse.book} ${verse.chapter}:${verse.verse}` })));
});

afterEach(() => { expect(mocks.remote).not.toHaveBeenCalled(); });

describe("local semantic verse previews", () => {
  it("hydrates ten ordered neighbors in exactly one local query with attribution and direct actions", async () => {
    const response = await get({ ref: "John 3:16" });
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const data = await response.json() as RelatedVersesResponse;
    expect(data).toMatchObject({ reference: "John 3:16", previewTranslation: "web", previewSource: { provider: "local", translation: "web", copyright: "Public Domain" }, previewNotice: null });
    expect(data.disclaimer).toContain("exploratory discovery aid, not doctrinal authority");
    expect(data.neighborhoodPath).toHaveLength(3);
    expect(data.neighbors.map((verse) => verse.reference)).toEqual(getVerseSemanticProfile("John 3:16")!.neighbors.map((verse) => verse.reference));
    expect(mocks.findMany).toHaveBeenCalledTimes(1);
    expect(mocks.findMany.mock.calls[0][0].where.translation).toBe("web");
    expect(mocks.findMany.mock.calls[0][0].where.OR).toHaveLength(10);
    for (const verse of data.neighbors) {
      expect(verse.text).toBe(`Local Scripture: ${verse.reference}`);
      expect(verse.chapterPath).toContain("/passage/");
      expect(verse.wordLensHref).toContain("/word-lens?");
      expect(verse.studyHref).toContain("/study?");
      expect(new URL(verse.compareHref, "http://localhost").searchParams.get("translations")).toBe("web,kjv,asv");
    }
  });

  it.each(["web", "kjv", "asv"])("uses the requested local %s edition and limit", async (translation) => {
    const data = await (await get({ ref: "Psalm 23:1", translation, limit: "3" })).json() as RelatedVersesResponse;
    expect(data.reference).toBe("Psalms 23:1");
    expect(data.neighbors).toHaveLength(3);
    expect(data.previewTranslation).toBe(translation);
    expect(data.previewSource).toMatchObject({ provider: "local", translation });
    expect(mocks.findMany.mock.calls[0][0].where.translation).toBe(translation);
  });

  it.each(["esv", "dbs:ENGNASB", "dbs:ENGWEB", "uhb", "unknown"])("falls back from %s to local WEB without any upstream request", async (translation) => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const data = await (await get({ ref: "Romans 8:28", translation })).json() as RelatedVersesResponse;
    expect(data).toMatchObject({ previewTranslation: "web", previewSource: { provider: "local", title: "World English Bible" } });
    expect(data.previewNotice).toContain("local public-domain WEB");
    expect(mocks.findMany).toHaveBeenCalledTimes(1);
    expect(mocks.findMany.mock.calls[0][0].where.translation).toBe("web");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("browses complete leaf membership with pagination, hydration, and source metadata", async () => {
    const leafId = getVerseSemanticProfile("John 3:16")!.leafId;
    const response = await get({ leaf: leafId, page: "2", pageSize: "25", translation: "asv" });
    expect(response.status).toBe(200);
    const data = await response.json() as LeafVersesResponse;
    const members = getLeafMemberReferences(leafId, 2, 25)!;
    expect(data).toMatchObject({ leafId, page: 2, pageSize: 25, total: members.total, totalPages: members.totalPages, previewSource: { translation: "asv", copyright: "Public Domain" } });
    expect(data.verses.map((verse) => verse.reference)).toEqual(members.verses.map((verse) => verse.reference));
    expect(data.verses.every((verse) => Boolean(verse.text && verse.chapterPath && verse.compareHref && verse.wordLensHref))).toBe(true);
    expect(mocks.findMany).toHaveBeenCalledTimes(1);
  });

  it("also falls back for licensed leaf previews", async () => {
    const data = await (await get({ leaf: "r09-m01-l01", translation: "esv" })).json();
    expect(data.previewTranslation).toBe("web");
    expect(mocks.findMany.mock.calls[0][0].where.translation).toBe("web");
  });

  it.each([
    {}, { ref: "" }, { ref: "garbage" }, { ref: "John 3" }, { ref: "John 3:16-18" }, { ref: "John 3:0" },
    { ref: "John 3:16", limit: "0" }, { ref: "John 3:16", limit: "11" }, { ref: "John 3:16", limit: "1.5" },
    { ref: "John 3:16", leaf: "r09-m01-l01" }, { ref: "John 3:16", page: "1" },
    { leaf: "bad" }, { leaf: "r09" }, { leaf: "r09-m01-l01", page: "0" },
    { leaf: "r09-m01-l01", pageSize: "26" }, { leaf: "r09-m01-l01", limit: "10" },
    { ref: "John 3:16", translation: "" }, { ref: "John 3:16", extra: "value" }
  ])("rejects invalid query %j before database access", async (query) => {
    expect((await get(query)).status).toBe(400);
    expect(mocks.findMany).not.toHaveBeenCalled();
  });

  it("rejects duplicate query arguments", async () => {
    expect((await GET(new Request("http://localhost/api/bible/related?ref=John+3:16&ref=John+3:17"))).status).toBe(400);
    expect(mocks.findMany).not.toHaveBeenCalled();
  });

  it.each([{ ref: "John 99:1" }, { ref: "Acts 8:37" }, { leaf: "r99-m99-l99" }])("reports an unindexed reference or leaf %j", async (query) => {
    expect((await get(query)).status).toBe(404);
    expect(mocks.findMany).not.toHaveBeenCalled();
  });

  it("preserves missing local previews explicitly without remote hydration", async () => {
    mocks.findMany.mockResolvedValue([]);
    const data = await (await get({ ref: "John 3:16" })).json() as RelatedVersesResponse;
    expect(data.neighbors).toHaveLength(10);
    expect(data.neighbors.every((verse) => verse.text === null && Boolean(verse.chapterPath))).toBe(true);
  });

  it("returns a clean retryable error if local hydration fails", async () => {
    mocks.findMany.mockRejectedValue(new Error("private database connection details"));
    const response = await get({ ref: "John 3:16" });
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "Local Scripture previews are temporarily unavailable. Please try again." });
  });
});
