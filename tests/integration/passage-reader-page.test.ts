import { renderToStaticMarkup } from "react-dom/server";
import { getLocalBibleVersion, toBibleSourceInfo } from "@/lib/bible";

const mocks = vi.hoisted(() => ({ chapter: vi.fn(), count: vi.fn(), rateLimit: vi.fn() }));
vi.mock("@/lib/bible-provider", () => ({ getChapterFromBible: mocks.chapter }));
vi.mock("@/lib/prisma", () => ({ prisma: { bibleVerse: { count: mocks.count } } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/passage/romans/8", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/scripture-rate-limit", () => ({ consumeDbsReadRateLimit: mocks.rateLimit }));
vi.mock("@/components/quick-jump-palette", () => ({ useQuickJump: () => ({ isOpen: false }) }));
vi.mock("@/components/translation-picker", () => ({ TranslationPicker: ({ value }: { value: string }) => value }));

import PassagePage from "@/app/passage/[book]/[chapter]/page";

const webSource = toBibleSourceInfo(getLocalBibleVersion("web")!);
const esvSource = { ...webSource, translation: "esv", provider: "esv" as const, title: "English Standard Version" };

function chapterPage(translation = "web", ref?: string, parallel?: string | string[], book = "romans") {
  return PassagePage({ params: Promise.resolve({ book, chapter: book === "genesis" ? "1" : "8" }),
    searchParams: Promise.resolve({ translation, ref, parallel }) });
}

beforeEach(() => {
  mocks.count.mockReset();
  mocks.chapter.mockReset();
  mocks.rateLimit.mockReset().mockResolvedValue({ allowed: true });
  mocks.chapter.mockResolvedValue({ resolvedBook: "Romans", data: {
    reference: "Romans 8", translationName: "World English Bible", source: webSource,
    verses: Array.from({ length: 10 }, (_, index) => ({ verse: index + 1, paragraph: 1, text: `Verse ${index + 1}`, notes: [] }))
  } });
});

describe("chapter reader server boundary", () => {
  it("preserves range highlighting for abbreviated references without extra ESV queries", async () => {
    const page = await chapterPage("web", "Rom 8:2-4");
    expect(page.props.highlightRange).toEqual({ start: 2, end: 4 });
    expect(page.props.book).toBe("Romans");
    expect(page.props.data.source.translation).toBe("web");
    expect(mocks.count).not.toHaveBeenCalled();
  });

  it.each([[100, true], [24, false]])("shares the ESV chapter allowance with its parallel quotation (%i book verses)", async (bookVerseCount, allowed) => {
    const result = await mocks.chapter();
    mocks.chapter.mockResolvedValue({ ...result, data: { ...result.data, source: esvSource } });
    mocks.count.mockResolvedValue(bookVerseCount);
    const page = await chapterPage("esv");
    expect(page.props.allowRepeatedEsv).toBe(allowed);
    expect(mocks.count).toHaveBeenCalledWith({ where: { translation: "web", bookOrder: 45 } });
  });

  it("keeps the chapter readable when the extra ESV allowance cannot be verified", async () => {
    const result = await mocks.chapter();
    mocks.chapter.mockResolvedValue({ ...result, data: { ...result.data, source: esvSource } });
    mocks.count.mockRejectedValue(new Error("Database unavailable"));
    const page = await chapterPage("esv");
    expect(page.props.allowRepeatedEsv).toBe(false);
    expect(page.props.data.verses).toHaveLength(10);
  });
});


describe("side-by-side chapters", () => {
  function edition(translation: string, verses = [1, 2, 3], reference = "Romans 8") {
    const source = translation === "esv" ? esvSource : translation.startsWith("dbs:")
      ? { ...webSource, translation, title: "DBS test edition", provider: "dbs" as const }
      : toBibleSourceInfo(getLocalBibleVersion(translation)!);
    return { resolvedBook: reference.split(" ")[0], data: { reference, translationName: source.title, source,
      verses: verses.map((verse) => ({ verse, paragraph: 1, text: `${translation} verse ${verse}`, notes: [] })) } };
  }

  it.each(["kjv", "ugnt"])("renders %s verse pairs with both attributions and preserved chapter links", async (parallel) => {
    mocks.chapter.mockImplementation(({ translation }) => edition(translation, translation === "web" ? [1, 2] : [1, 3]));
    const page = await chapterPage("web", undefined, parallel);
    expect(page.props.parallelData.source.translation).toBe(parallel);
    const html = renderToStaticMarkup(page);
    expect(html).toContain('class="parallelChapterGrid readerScripture"');
    expect(html.match(/class="parallelVersePair"/g)).toHaveLength(3);
    const first = html.split('data-verse="1"')[1].split('data-verse="2"')[0];
    expect(first).toContain("web verse 1"); expect(first).toContain(`${parallel} verse 1`);
    const second = html.split('data-verse="2"')[1].split('data-verse="3"')[0];
    expect(second).toContain("web verse 2"); expect(second).toContain("Verse 2 is unavailable");
    expect(html).toContain("Verse 3 is unavailable"); expect(html).toContain(`${parallel} verse 3`);
    expect(html.match(/class="scriptureAttribution"/g)).toHaveLength(2);
    expect(html).toContain(getLocalBibleVersion(parallel)!.title);
    expect(html.match(new RegExp(`translation=web&amp;parallel=${parallel}`, "g"))).toHaveLength(4);
    if (parallel === "ugnt") expect(html).toContain('lang="grc"');
  });

  it("keeps Genesis readable when original Greek is unavailable", async () => {
    mocks.chapter.mockImplementation(({ translation }) => translation === "ugnt" ? { data: null, error: "No Greek chapter in Genesis." } : edition(translation, [1], "Genesis 1"));
    const page = await chapterPage("web", undefined, "ugnt", "genesis");
    expect(page.props.parallelData).toBeNull(); expect(page.props.parallelTranslation).toBe("ugnt");
    const html = renderToStaticMarkup(page);
    expect(html).toContain("web verse 1"); expect(html).toContain("Parallel chapter unavailable: No Greek chapter in Genesis.");
    expect(html).not.toContain('class="parallelChapterGrid readerScripture"');
    expect(html).toContain("Close parallel");
  });

  it.each(["web", "invalid", "dbs:"])("ignores duplicate or invalid parallel=%s", async (parallel) => {
    const page = await chapterPage("web", undefined, parallel);
    expect(page.props.parallelTranslation).toBeUndefined(); expect(mocks.chapter).toHaveBeenCalledTimes(1);
    expect(mocks.rateLimit).not.toHaveBeenCalled();
  });

  it("takes the first parallel query value", async () => {
    mocks.chapter.mockImplementation(({ translation }) => edition(translation));
    expect((await chapterPage("web", undefined, ["kjv", "ugnt"])).props.parallelTranslation).toBe("kjv");
  });

  it("rate limits DBS in the parallel column before fetching and preserves primary text on denial", async () => {
    mocks.rateLimit.mockResolvedValue({ allowed: false });
    const page = await chapterPage("web", undefined, "dbs:ENGNASB");
    expect(mocks.rateLimit).toHaveBeenCalledTimes(1); expect(mocks.chapter).toHaveBeenCalledTimes(1);
    expect(page.props.parallelData).toBeNull(); expect(page.props.data.source.translation).toBe("web");
    expect(page.props.parallelError).toContain("Too many Bible text requests");
  });

  it("authorizes both DBS columns once for the page", async () => {
    mocks.chapter.mockImplementation(({ translation }) => edition(translation));
    const page = await chapterPage("dbs:ENGNASB", undefined, "dbs:ENGKJV");
    expect(mocks.rateLimit).toHaveBeenCalledTimes(1); expect(mocks.chapter).toHaveBeenCalledTimes(2);
    expect(page.props.parallelData.source.translation).toBe("dbs:ENGKJV");
  });

  it.each([[100, true], [8, false]])("reserves the parallel ESV chapter and the drawer verse together (%i verses)", async (bookCount, repeated) => {
    mocks.chapter.mockImplementation(({ translation }) => edition(translation));
    mocks.count.mockResolvedValue(bookCount);
    const page = await chapterPage("web", undefined, "esv");
    expect(page.props.parallelData.source.translation).toBe("esv");
    expect(page.props.allowRepeatedEsv).toBe(repeated);
    expect(mocks.count).toHaveBeenCalledTimes(1);
  });

  it.each(["limit", "unverifiable"])("withholds parallel ESV when its budget is %s", async (reason) => {
    mocks.chapter.mockImplementation(({ translation }) => edition(translation));
    if (reason === "limit") mocks.count.mockResolvedValue(6);
    else mocks.count.mockRejectedValue(new Error("Database unavailable"));
    const page = await chapterPage("web", undefined, "esv");
    expect(page.props.parallelData).toBeNull(); expect(page.props.parallelError).toMatch(/ESV/);
    expect(renderToStaticMarkup(page)).not.toContain("esv verse 1");
    expect(page.props.data.source.translation).toBe("web");
  });

  it("withholds an oversized primary ESV chapter", async () => {
    mocks.chapter.mockImplementation(({ translation }) => edition(translation));
    mocks.count.mockResolvedValue(6);
    const html = renderToStaticMarkup(await chapterPage("esv", undefined, "kjv"));
    expect(html).toContain("per-page quotation limits"); expect(html).not.toContain("esv verse 1");
  });
});
