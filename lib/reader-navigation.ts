import { getBibleBook } from "@/lib/bible-books";
import { LOCAL_SEARCH_TRANSLATIONS } from "@/lib/bible-search-query";
import { buildPassagePath, parseScriptureReference } from "@/lib/scripture";

export function getScriptureEntryPath(
  input: string,
  translation: string,
  allowStudy = false,
  askStudy = false
): string | null {
  const query = input.trim();
  if (!query) return null;
  const parsed = parseScriptureReference(query);
  const book = parsed ? getBibleBook(parsed.book) : null;
  if (!askStudy && parsed && book && parsed.chapter <= book.chapters) {
    if (!parsed.verseStart) {
      return `/passage/${book.slug}/${parsed.chapter}?${new URLSearchParams({ translation })}`;
    }
    const reference = `${book.name} ${parsed.chapter}${parsed.verseStart
      ? `:${parsed.verseStart}${parsed.verseEnd ? `-${parsed.verseEnd}` : ""}` : ""}`;
    return buildPassagePath(reference, translation);
  }
  if (allowStudy && (askStudy || /\?$|^(?:how|why|what|who|when|where|can|does|is|help|explain)\b/i.test(query))) {
    return `/study?${new URLSearchParams({ prompt: query, translation })}`;
  }
  const searchTranslation =
    translation === "all" || (LOCAL_SEARCH_TRANSLATIONS as readonly string[]).includes(translation)
      ? translation
      : "web";
  return `/search?${new URLSearchParams({ q: query, translation: searchTranslation })}`;
}
