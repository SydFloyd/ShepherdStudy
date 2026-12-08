import { useEffect, useState } from "react";

import {
  BOOKMARKS_KEY, LAST_READ_KEY, READING_STATE_EVENT, readBookmarks, readLastRead,
  type ReadingBookmark
} from "@/lib/reading-bookmarks";

function useReadingStorage<T>(key: string, read: () => T, initialState: T) {
  const [value, setValue] = useState(initialState);

  useEffect(() => {
    function refresh() { setValue(read()); }
    function onReadingState(event: Event) {
      if ((event as CustomEvent<string>).detail === key) refresh();
    }
    function onStorage(event: StorageEvent) {
      if (event.key === null || event.key === key) refresh();
    }
    window.addEventListener(READING_STATE_EVENT, onReadingState);
    window.addEventListener("storage", onStorage);
    refresh();
    return () => {
      window.removeEventListener(READING_STATE_EVENT, onReadingState);
      window.removeEventListener("storage", onStorage);
    };
  }, [key, read]);

  return value;
}

const EMPTY_BOOKMARKS: ReadingBookmark[] = [];

export function useLastRead() {
  return useReadingStorage(LAST_READ_KEY, readLastRead, null);
}

export function useReadingBookmarks() {
  return useReadingStorage(BOOKMARKS_KEY, readBookmarks, EMPTY_BOOKMARKS);
}
