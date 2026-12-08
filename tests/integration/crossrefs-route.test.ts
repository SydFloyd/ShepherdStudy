import { GET } from "@/app/api/bible/crossrefs/route";
import type { CrossReferencesResponse } from "@/lib/cross-references-contract";

type Verse = { book: string; chapter: number; verse: number };
const { findMany, remote } = vi.hoisted(() => ({ findMany: vi.fn(), remote: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { bibleVerse: { findMany } } }));
vi.mock("@/lib/bible-provider", () => ({ resolvePassageFromBible: remote }));

function get(params: Record<string, string>) {
  return GET(new Request(`http://localhost/api/bible/crossrefs?${new URLSearchParams(params)}`));
}

function reference({ book, chapter, verse }: Verse) {
  return `${book} ${chapter}:${verse}`;
}

beforeEach(() => {
  findMany.mockReset().mockImplementation(async ({ where }: { where: { OR: Verse[] } }) =>
    [...where.OR].reverse().map((verse) => ({ ...verse, text: ` Local ${reference(verse)}. ` })));
});

afterEach(() => { expect(remote).not.toHaveBeenCalled(); });

describe("GET /api/bible/crossrefs", () => {
  it.each(["web", "kjv", "asv"])("hydrates ranked references in a single local %s query with CC-BY attribution", async (translation) => {
    const response = await get({ ref: "John 3:16", translation, limit: "2" });
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const data = await response.json() as CrossReferencesResponse;
    expect(data).toMatchObject({
      reference: "John 3:16", total: 20, previewTranslation: translation, previewNotice: null,
      previewSource: { provider: "local", translation, copyright: "Public Domain" },
      attribution: { source: "OpenBible.info", license: "CC-BY", url: "https://www.openbible.info/labs/cross-references/" },
      items: [
        { reference: "Romans 5:8", text: "Local Romans 5:8.", votes: 1003 },
        { reference: "1 John 4:9-10", text: "Local 1 John 4:9. Local 1 John 4:10.", votes: 713 }
      ]
    });
    expect(data.items[0].chapterPath).toContain(`translation=${translation}`);
    expect(data.items[0].wordLensHref).toContain("mode=lexical");
    expect(findMany).toHaveBeenCalledOnce();
    expect(findMany.mock.calls[0][0].where).toMatchObject({ translation, OR: [
      { book: "Romans", chapter: 5, verse: 8 }, { book: "1 John", chapter: 4, verse: 9 }, { book: "1 John", chapter: 4, verse: 10 }
    ] });
  });

  it("caps previews at the first three verses and preserves canonical order across chapters", async () => {
    const sameChapter = await (await get({ ref: "1 Cor 1:24" })).json() as CrossReferencesResponse;
    expect(sameChapter.items.find((item) => item.reference === "Proverbs 8:22-30")?.text)
      .toBe("Local Proverbs 8:22. Local Proverbs 8:23. Local Proverbs 8:24. …");
    expect(findMany.mock.calls[0][0].where.OR).not.toContainEqual({ book: "Proverbs", chapter: 8, verse: 25 });
    const crossChapter = await (await get({ ref: "1 Chronicles 1:1" })).json() as CrossReferencesResponse;
    expect(crossChapter.items.find((item) => item.reference === "Genesis 4:25-5:32")?.text)
      .toBe("Local Genesis 4:25. Local Genesis 4:26. Local Genesis 5:1. …");
    const exact = await (await get({ ref: "Genesis 1:1", limit: "1" })).json() as CrossReferencesResponse;
    expect(exact.items[0].text).toBe("Local John 1:1. Local John 1:2. Local John 1:3.");
  });

  it.each(["esv", "dbs:ENGNASB", "dbs:ENGWEB", "uhb"])("uses only local WEB previews for %s", async (translation) => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const response = await get({ ref: "Genesis 1:1", translation, limit: "20" });
    expect(response.status).toBe(200);
    const data = await response.json() as CrossReferencesResponse;
    expect(data.items).toHaveLength(20);
    expect(data).toMatchObject({
      previewTranslation: "web", previewSource: { provider: "local", title: "World English Bible" },
      previewNotice: "Previews use the local public-domain WEB edition."
    });
    expect(findMany.mock.calls[0][0].where.translation).toBe("web");
    expect(data.items[0].chapterPath).toContain("translation=web");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each([
    {}, { ref: "" }, { ref: "Jhnn 3:16" }, { ref: "John 3" }, { ref: "John 3:16-16" }, { ref: "John 3:0" },
    { ref: "John 3:16", limit: "0" }, { ref: "John 3:16", limit: "21" }, { ref: "John 3:16", limit: "1.5" },
    { ref: "John 3:16", limit: "1e1" }, { ref: "John 3:16", translation: "dbs:" }, { ref: "John 3:16", extra: "value" }
  ])("rejects malformed parameters %j before querying local rows", async (query) => {
    expect((await get(query as Record<string, string>)).status).toBe(400);
    expect(findMany).not.toHaveBeenCalled();
  });

  it("rejects duplicate parameters", async () => {
    const response = await GET(new Request("http://localhost/api/bible/crossrefs?ref=John+3:16&limit=1&limit=2"));
    expect(response.status).toBe(400);
    expect(findMany).not.toHaveBeenCalled();
  });

  it("distinguishes an unknown verse from a canonical verse with no references", async () => {
    expect((await get({ ref: "John 99:1" })).status).toBe(404);
    expect((await get({ ref: "Acts 8:37" })).status).toBe(404);
    const empty = await get({ ref: "Genesis 1:8" });
    expect(empty.status).toBe(200);
    expect(await empty.json()).toMatchObject({ reference: "Genesis 1:8", total: 0, items: [] });
    expect(findMany).not.toHaveBeenCalled();
  });

  it("keeps references when local text is missing and returns a retryable error on a database failure", async () => {
    findMany.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error("private database connection details"));
    const missing = await get({ ref: "John 3:16", limit: "1" });
    expect(await missing.json()).toMatchObject({ items: [{ reference: "Romans 5:8", text: null }] });
    const unavailable = await get({ ref: "John 3:16" });
    expect(unavailable.status).toBe(503);
    expect(await unavailable.json()).toEqual({ error: "Local Scripture previews are temporarily unavailable. Please try again." });
  });
});
