import { BOOK_CODE_ENTRIES } from "@/lib/bible";
import { BIBLE_BOOKS, getAdjacentChapter, getBookChapterCount } from "@/lib/bible-books";

describe("canonical Bible chapter catalog", () => {
  it("contains all 66 books in canonical order, with 39 OT and 27 NT books", () => {
    expect(BIBLE_BOOKS.map((book) => book.name)).toEqual(BOOK_CODE_ENTRIES.map(([, name]) => name));
    expect(BIBLE_BOOKS.map((book) => book.order)).toEqual(Array.from({ length: 66 }, (_, index) => index + 1));
    expect(BIBLE_BOOKS.filter((book) => book.testament === "ot")).toHaveLength(39);
    expect(BIBLE_BOOKS.filter((book) => book.testament === "nt")).toHaveLength(27);
    expect(new Set(BIBLE_BOOKS.map((book) => book.slug)).size).toBe(66);
    expect(BIBLE_BOOKS.every((book) => book.slug === book.name.toLowerCase().replace(/\s+/g, "-"))).toBe(true);
  });

  it("has the exact chapter count for each book, totaling 1,189", () => {
    expect(BIBLE_BOOKS.map((book) => book.chapters)).toEqual([
      50, 40, 27, 36, 34, 24, 21, 4, 31, 24, 22, 25, 29, 36, 10, 13, 10, 42, 150,
      31, 12, 8, 66, 52, 5, 48, 12, 14, 3, 9, 1, 4, 7, 3, 3, 3, 2, 14, 4,
      28, 16, 24, 21, 28, 16, 16, 13, 6, 6, 4, 4, 5, 3, 6, 4, 3, 1, 13, 5, 5,
      3, 5, 1, 1, 1, 22
    ]);
    expect(BIBLE_BOOKS.reduce((sum, book) => sum + book.chapters, 0)).toBe(1189);
  });

  it.each([["Genesis", 50], ["Psalm", 150], ["Rom", 16], ["Song of Songs", 8], ["1-samuel", 31]])(
    "resolves %s to %i chapters", (book, count) => expect(getBookChapterCount(book)).toBe(count)
  );

  it("handles the beginning and end of Scripture", () => {
    expect(getAdjacentChapter("Genesis", 1)).toEqual({ previous: null,
      next: { book: "Genesis", chapter: 2, path: "/passage/genesis/2" } });
    expect(getAdjacentChapter("Revelation", 22)).toEqual({
      previous: { book: "Revelation", chapter: 21, path: "/passage/revelation/21" }, next: null });
  });

  it("crosses book and testament boundaries in both directions", () => {
    expect(getAdjacentChapter("Genesis", 50).next).toEqual({ book: "Exodus", chapter: 1, path: "/passage/exodus/1" });
    expect(getAdjacentChapter("Exodus", 1).previous).toEqual({ book: "Genesis", chapter: 50, path: "/passage/genesis/50" });
    expect(getAdjacentChapter("Malachi", 4).next).toEqual({ book: "Matthew", chapter: 1, path: "/passage/matthew/1" });
    expect(getAdjacentChapter("Matthew", 1).previous).toEqual({ book: "Malachi", chapter: 4, path: "/passage/malachi/4" });
    expect(getAdjacentChapter("1 Samuel", 31).next?.path).toBe("/passage/2-samuel/1");
  });

  it("walks all 1,189 chapters exactly once with reversible neighbors", () => {
    let current = { book: "Genesis", chapter: 1, path: "/passage/genesis/1" };
    const visited = new Set<string>();
    while (true) {
      expect(visited.has(current.path)).toBe(false);
      visited.add(current.path);
      const next = getAdjacentChapter(current.book, current.chapter).next;
      if (!next) break;
      expect(getAdjacentChapter(next.book, next.chapter).previous).toEqual(current);
      current = next;
    }
    expect(visited.size).toBe(1189);
    expect(current.book).toBe("Revelation");
    expect(current.chapter).toBe(22);
  });

  it.each([["unknown book", 1], ["Genesis", 0], ["Genesis", 51], ["John", 1.5], ["John", NaN]])(
    "returns no navigation for invalid input %s %s", (book, chapter) => {
      expect(getAdjacentChapter(book, chapter)).toEqual({ previous: null, next: null });
    }
  );
});
