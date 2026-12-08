import { resolveBibleBookCandidates } from "@/lib/bible";

export type BibleBook = {
  name: string;
  slug: string;
  testament: "ot" | "nt";
  chapters: number;
  order: number;
};

// Protestant canon, in reading order. Chapter divisions follow English editions.
const BOOK_CHAPTERS: ReadonlyArray<readonly [string, number]> = [
  ["Genesis", 50], ["Exodus", 40], ["Leviticus", 27], ["Numbers", 36],
  ["Deuteronomy", 34], ["Joshua", 24], ["Judges", 21], ["Ruth", 4],
  ["1 Samuel", 31], ["2 Samuel", 24], ["1 Kings", 22], ["2 Kings", 25],
  ["1 Chronicles", 29], ["2 Chronicles", 36], ["Ezra", 10], ["Nehemiah", 13],
  ["Esther", 10], ["Job", 42], ["Psalms", 150], ["Proverbs", 31],
  ["Ecclesiastes", 12], ["Song of Solomon", 8], ["Isaiah", 66], ["Jeremiah", 52],
  ["Lamentations", 5], ["Ezekiel", 48], ["Daniel", 12], ["Hosea", 14],
  ["Joel", 3], ["Amos", 9], ["Obadiah", 1], ["Jonah", 4], ["Micah", 7],
  ["Nahum", 3], ["Habakkuk", 3], ["Zephaniah", 3], ["Haggai", 2],
  ["Zechariah", 14], ["Malachi", 4], ["Matthew", 28], ["Mark", 16],
  ["Luke", 24], ["John", 21], ["Acts", 28], ["Romans", 16],
  ["1 Corinthians", 16], ["2 Corinthians", 13], ["Galatians", 6],
  ["Ephesians", 6], ["Philippians", 4], ["Colossians", 4],
  ["1 Thessalonians", 5], ["2 Thessalonians", 3], ["1 Timothy", 6],
  ["2 Timothy", 4], ["Titus", 3], ["Philemon", 1], ["Hebrews", 13],
  ["James", 5], ["1 Peter", 5], ["2 Peter", 3], ["1 John", 5],
  ["2 John", 1], ["3 John", 1], ["Jude", 1], ["Revelation", 22]
];

export const BIBLE_BOOKS: readonly BibleBook[] = BOOK_CHAPTERS.map(
  ([name, chapters], index) => ({
    name,
    slug: name.toLowerCase().replace(/\s+/g, "-"),
    testament: index < 39 ? "ot" : "nt",
    chapters,
    order: index + 1
  })
);

export function getBibleBook(bookName: string): BibleBook | null {
  const normalized = bookName.trim().toLowerCase();
  const exact = BIBLE_BOOKS.find(
    (book) => book.name.toLowerCase() === normalized || book.slug === normalized
  );
  if (exact) return exact;

  const candidates = resolveBibleBookCandidates(bookName);
  // Ambiguous names should never silently navigate into a different book.
  return candidates.length === 1
    ? BIBLE_BOOKS.find((book) => book.name === candidates[0]) ?? null
    : null;
}

export function getBookChapterCount(bookName: string): number | null {
  return getBibleBook(bookName)?.chapters ?? null;
}

type ChapterLocation = { book: string; chapter: number; path: string };

function chapterLocation(book: BibleBook, chapter: number): ChapterLocation {
  return { book: book.name, chapter, path: `/passage/${book.slug}/${chapter}` };
}

export function getAdjacentChapter(bookName: string, chapter: number): {
  previous: ChapterLocation | null;
  next: ChapterLocation | null;
} {
  const book = getBibleBook(bookName);
  if (!book || !Number.isInteger(chapter) || chapter < 1 || chapter > book.chapters) {
    return { previous: null, next: null };
  }

  const previousBook = BIBLE_BOOKS[book.order - 2];
  const nextBook = BIBLE_BOOKS[book.order];
  return {
    previous: chapter > 1
      ? chapterLocation(book, chapter - 1)
      : previousBook ? chapterLocation(previousBook, previousBook.chapters) : null,
    next: chapter < book.chapters
      ? chapterLocation(book, chapter + 1)
      : nextBook ? chapterLocation(nextBook, 1) : null
  };
}
