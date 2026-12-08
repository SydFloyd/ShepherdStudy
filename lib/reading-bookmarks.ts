import { bibleTranslationIdSchema } from "@/lib/bible";
import { getBibleBook } from "@/lib/bible-books";
import { parseScriptureReference } from "@/lib/scripture";

export const LAST_READ_KEY = "shepherdstudy.lastRead.v1";
export const BOOKMARKS_KEY = "shepherdstudy.bookmarks.v1";
export const READING_STATE_EVENT = "shepherdstudy:reading-state";

const MAX_BOOKMARKS = 100;
const MAX_EXCERPT_LENGTH = 140;
type ReadingStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type ReadingKey = typeof LAST_READ_KEY | typeof BOOKMARKS_KEY;

export type LastRead = {
  book: string;
  slug: string;
  chapter: number;
  translation: string;
  savedAt: number;
};

export type ReadingBookmark = LastRead & {
  reference: string;
  verse: number;
  excerpt: string;
};

function readStored(key: ReadingKey, storage?: ReadingStorage): unknown {
  try {
    const raw = (storage ?? window.localStorage).getItem(key);
    return raw === null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

function writeStored(key: ReadingKey, value: LastRead | ReadingBookmark[] | null, storage?: ReadingStorage): boolean {
  try {
    const target = storage ?? window.localStorage;
    if (value === null) target.removeItem(key);
    else target.setItem(key, JSON.stringify(value));
  } catch {
    return false;
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(READING_STATE_EVENT, { detail: key }));
  }
  return true;
}

function positiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function sanitizeLastRead(value: unknown): LastRead | null {
  if (!value || typeof value !== "object") return null;
  const { book, slug, chapter, translation, savedAt } = value as Record<string, unknown>;
  if (typeof book !== "string" || typeof slug !== "string" ||
    !positiveInteger(chapter) || !positiveInteger(savedAt)) return null;
  const canonical = getBibleBook(book);
  const version = bibleTranslationIdSchema.safeParse(translation);
  if (!canonical || canonical.slug !== slug || !version.success) return null;
  return { book: canonical.name, slug, chapter, translation: version.data, savedAt };
}

function canonicalVerseReference(reference: string): string | null {
  const parsed = parseScriptureReference(reference.trim());
  const book = parsed && getBibleBook(parsed.book);
  if (!book || !parsed?.verseStart || parsed.verseEnd !== undefined) return null;
  return `${book.name} ${parsed.chapter}:${parsed.verseStart}`;
}

function sanitizeBookmark(value: unknown): ReadingBookmark | null {
  const location = sanitizeLastRead(value);
  if (!location) return null;
  const { reference, verse, excerpt } = value as Record<string, unknown>;
  if (typeof reference !== "string" || !positiveInteger(verse) || typeof excerpt !== "string") return null;
  const canonical = `${location.book} ${location.chapter}:${verse}`;
  if (canonicalVerseReference(reference) !== canonical) return null;
  const characters = Array.from(excerpt.trim().replace(/\s+/g, " "));
  const shortExcerpt = characters.length > MAX_EXCERPT_LENGTH
    ? `${characters.slice(0, MAX_EXCERPT_LENGTH - 1).join("").trimEnd()}…`
    : characters.join("");
  return { ...location, reference: canonical, verse, excerpt: shortExcerpt };
}

export function readLastRead(storage?: ReadingStorage): LastRead | null {
  return sanitizeLastRead(readStored(LAST_READ_KEY, storage));
}

export function saveLastRead(location: Omit<LastRead, "savedAt">, storage?: ReadingStorage): boolean {
  const entry = sanitizeLastRead({ ...location, savedAt: Date.now() });
  return entry !== null && writeStored(LAST_READ_KEY, entry, storage);
}

export function clearLastRead(storage?: ReadingStorage): boolean {
  return writeStored(LAST_READ_KEY, null, storage);
}

export function readBookmarks(storage?: ReadingStorage): ReadingBookmark[] {
  const stored = readStored(BOOKMARKS_KEY, storage);
  if (!Array.isArray(stored)) return [];
  const sorted = stored.map(sanitizeBookmark).filter((entry) => entry !== null)
    .sort((left, right) => right.savedAt - left.savedAt);
  const entries = new Map<string, ReadingBookmark>();
  for (const entry of sorted) {
    if (!entries.has(entry.reference)) entries.set(entry.reference, entry);
    if (entries.size === MAX_BOOKMARKS) break;
  }
  return Array.from(entries.values());
}

/** Returns the new pressed state, or null if the change could not be saved. */
export function toggleBookmark(input: Omit<ReadingBookmark, "savedAt">, storage?: ReadingStorage): boolean | null {
  const entry = sanitizeBookmark({ ...input, savedAt: Date.now() });
  if (!entry) return null;
  const bookmarks = readBookmarks(storage);
  const remaining = bookmarks.filter((bookmark) => bookmark.reference !== entry.reference);
  const added = remaining.length === bookmarks.length;
  const next = added ? [entry, ...remaining].slice(0, MAX_BOOKMARKS) : remaining;
  return writeStored(BOOKMARKS_KEY, next.length ? next : null, storage) ? added : null;
}

export function removeBookmark(reference: string, storage?: ReadingStorage): boolean {
  const canonical = canonicalVerseReference(reference);
  if (!canonical) return false;
  const remaining = readBookmarks(storage).filter((bookmark) => bookmark.reference !== canonical);
  return writeStored(BOOKMARKS_KEY, remaining.length ? remaining : null, storage);
}

export function isBookmarked(reference: string, storage?: ReadingStorage): boolean {
  const canonical = canonicalVerseReference(reference);
  return readBookmarks(storage).some((bookmark) => bookmark.reference === canonical);
}

export function clearBookmarks(storage?: ReadingStorage): boolean {
  return writeStored(BOOKMARKS_KEY, null, storage);
}

export function readingLocationHref(location: LastRead | ReadingBookmark) {
  const query = new URLSearchParams({ translation: location.translation });
  const path = `/passage/${location.slug}/${location.chapter}` as const;
  if ("verse" in location) {
    query.set("ref", location.reference);
    return `${path}?${query}#verse-${location.verse}` as const;
  }
  return `${path}?${query}` as const;
}
