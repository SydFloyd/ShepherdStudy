import { afterEach, describe, expect, it, vi } from "vitest";

import {
  BOOKMARKS_KEY, LAST_READ_KEY, READING_STATE_EVENT,
  clearBookmarks, clearLastRead, isBookmarked, readBookmarks, readLastRead,
  removeBookmark, saveLastRead, toggleBookmark
} from "@/lib/reading-bookmarks";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
    removeItem: (key: string) => { data.delete(key); }
  };
}

const chapter = { book: "John", slug: "john", chapter: 1, translation: "web" };
const verse = { ...chapter, reference: "John 1:1", verse: 1, excerpt: "In the beginning was the Word." };

afterEach(() => vi.unstubAllGlobals());

describe("local reading state", () => {
  it("saves, replaces and clears the last chapter, notifying browser listeners", () => {
    const localStorage = memoryStorage();
    const dispatchEvent = vi.fn();
    vi.stubGlobal("window", { localStorage, dispatchEvent });
    vi.spyOn(Date, "now").mockReturnValue(1000);

    expect(readLastRead()).toBeNull();
    expect(saveLastRead(chapter)).toBe(true);
    expect(readLastRead()).toEqual({ ...chapter, savedAt: 1000 });
    expect(dispatchEvent).toHaveBeenLastCalledWith(expect.objectContaining({
      type: READING_STATE_EVENT, detail: LAST_READ_KEY
    }));
    expect(saveLastRead({ ...chapter, chapter: 3, translation: "dbs:ENGNASB" })).toBe(true);
    expect(readLastRead()).toMatchObject({ chapter: 3, translation: "dbs:ENGNASB" });
    expect(clearLastRead()).toBe(true);
    expect(localStorage.getItem(LAST_READ_KEY)).toBeNull();
  });

  it("toggles one bookmark per canonical verse across Bible editions", () => {
    const storage = memoryStorage();
    expect(toggleBookmark(verse, storage)).toBe(true);
    expect(isBookmarked("Jn 1:1", storage)).toBe(true);
    expect(readBookmarks(storage)).toEqual([{ ...verse, savedAt: expect.any(Number) }]);
    expect(toggleBookmark({ ...verse, reference: "Jn 1:1", translation: "kjv" }, storage)).toBe(false);
    expect(isBookmarked("John 1:1", storage)).toBe(false);
    expect(storage.getItem(BOOKMARKS_KEY)).toBeNull();
  });

  it("notifies reading controls when bookmarks change in this window", () => {
    const localStorage = memoryStorage();
    const dispatchEvent = vi.fn();
    vi.stubGlobal("window", { localStorage, dispatchEvent });
    expect(toggleBookmark(verse)).toBe(true);
    expect(removeBookmark("John 1:1")).toBe(true);
    expect(dispatchEvent).toHaveBeenCalledTimes(2);
    expect(dispatchEvent).toHaveBeenLastCalledWith(expect.objectContaining({
      type: READING_STATE_EVENT, detail: BOOKMARKS_KEY
    }));
  });

  it("keeps the newest copy of each reference when stored entries contain duplicates", () => {
    const storage = memoryStorage();
    storage.setItem(BOOKMARKS_KEY, JSON.stringify([
      { ...verse, reference: "Jn 1:1", savedAt: 10 },
      { ...verse, reference: "John 1:2", verse: 2, savedAt: 20 },
      { ...verse, translation: "kjv", savedAt: 30 },
      { ...verse, slug: "../../read", savedAt: 40 }
    ]));
    expect(readBookmarks(storage)).toMatchObject([
      { reference: "John 1:1", translation: "kjv", savedAt: 30 },
      { reference: "John 1:2", savedAt: 20 }
    ]);
    expect(removeBookmark("Jn 1:1", storage)).toBe(true);
    expect(readBookmarks(storage).map((bookmark) => bookmark.reference)).toEqual(["John 1:2"]);
    expect(clearBookmarks(storage)).toBe(true);
    expect(readBookmarks(storage)).toEqual([]);
  });

  it("keeps at most 100 bookmarks, newest first, and trims long excerpts", () => {
    const storage = memoryStorage();
    for (let number = 1; number <= 102; number++) {
      expect(toggleBookmark({
        book: "Psalms", slug: "psalms", chapter: 119, verse: number,
        reference: `Psalm 119:${number}`, excerpt: "א".repeat(180), translation: "web"
      }, storage)).toBe(true);
    }
    const bookmarks = readBookmarks(storage);
    expect(bookmarks.map((bookmark) => bookmark.verse)).toEqual(Array.from({ length: 100 }, (_, index) => 102 - index));
    expect(bookmarks[0].excerpt).toBe(`${"א".repeat(139)}…`);
    expect(JSON.parse(storage.getItem(BOOKMARKS_KEY)!).length).toBe(100);
  });

  it("can recover from invalid JSON and unexpected or unsafe stored values", () => {
    const storage = memoryStorage();
    storage.setItem(LAST_READ_KEY, "{broken");
    storage.setItem(BOOKMARKS_KEY, "{broken");
    expect(readLastRead(storage)).toBeNull();
    expect(readBookmarks(storage)).toEqual([]);
    expect(saveLastRead(chapter, storage)).toBe(true);
    expect(toggleBookmark(verse, storage)).toBe(true);
    storage.setItem(LAST_READ_KEY, JSON.stringify({ ...chapter, slug: "//example.org", savedAt: 1 }));
    storage.setItem(BOOKMARKS_KEY, JSON.stringify({ ...verse, savedAt: 1 }));
    expect(readLastRead(storage)).toBeNull();
    expect(readBookmarks(storage)).toEqual([]);
  });

  it("returns empty state on the server or when the browser denies storage", () => {
    for (const unavailableWindow of [undefined, {
      get localStorage() { throw new Error("Storage denied"); }
    }]) {
      vi.stubGlobal("window", unavailableWindow);
      expect(readLastRead()).toBeNull();
      expect(readBookmarks()).toEqual([]);
      expect(isBookmarked(verse.reference)).toBe(false);
      expect(saveLastRead(chapter)).toBe(false);
      expect(toggleBookmark(verse)).toBeNull();
      expect(removeBookmark(verse.reference)).toBe(false);
      expect(clearLastRead()).toBe(false);
      expect(clearBookmarks()).toBe(false);
    }
  });
});
