import { getLocalBibleVersion, toBibleSourceInfo } from "@/lib/bible";

const mocks = vi.hoisted(() => ({ chapter: vi.fn(), count: vi.fn() }));
vi.mock("@/lib/bible-provider", () => ({ getChapterFromBible: mocks.chapter }));
vi.mock("@/lib/prisma", () => ({ prisma: { bibleVerse: { count: mocks.count } } }));
vi.mock("@/components/passage-reader", () => ({ PassageReader: () => null }));

import PassagePage from "@/app/passage/[book]/[chapter]/page";

const webSource = toBibleSourceInfo(getLocalBibleVersion("web")!);
const esvSource = { ...webSource, translation: "esv", provider: "esv" as const, title: "English Standard Version" };

function chapterPage(translation = "web", ref?: string) {
  return PassagePage({ params: Promise.resolve({ book: "romans", chapter: "8" }),
    searchParams: Promise.resolve({ translation, ref }) });
}

beforeEach(() => {
  mocks.count.mockReset();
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
