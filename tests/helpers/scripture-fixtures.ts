import { getLocalBibleVersion, toBibleSourceInfo } from "@/lib/bible";
import type { BibleSourceInfo } from "@/lib/bible";
import type { PassageResolutionResult } from "@/lib/local-bible";

export function resolvedPassage(translation = "web", verseCount = 1): Extract<PassageResolutionResult, { ok: true }> {
  const local = getLocalBibleVersion(translation);
  const source: BibleSourceInfo = local ? toBibleSourceInfo(local) : {
    ...toBibleSourceInfo(getLocalBibleVersion("web")!),
    translation,
    provider: translation === "esv" ? "esv" : "dbs",
    providerId: translation,
    title: translation === "esv" ? "English Standard Version" : "NASB",
    copyright: "Test edition copyright"
  };
  return {
    ok: true,
    parsed: { book: "John", chapter: 3, verseStart: 16 },
    resolvedBook: "John",
    resolvedReference: "John 3:16",
    chapterReference: "John 3",
    chapterPath: "/passage/john/3",
    translationName: source.title,
    source,
    selectedVerses: Array.from({ length: verseCount }, (_, index) => ({ verse: 16 + index, paragraph: 1, text: "  For God so loved the world.  ", notes: [] })),
    chapterVerses: [{ verse: 1, paragraph: 1, text: "Unselected chapter text", notes: [] }]
  };
}

export const searchVerse = {
  book: "John", bookOrder: 43, chapter: 10, verse: 11,
  translation: "web", text: "I am the good shepherd. The good shepherd lays down his life for the sheep."
};
