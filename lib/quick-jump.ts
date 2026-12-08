import { BIBLE_BOOKS, getBibleBook } from "@/lib/bible-books";
import { parseBibleSearchQuery } from "@/lib/bible-search-query";
import { getScriptureEntryPath } from "@/lib/reader-navigation";
import { buildPassagePath } from "@/lib/scripture";

export type QuickJumpAction = { id: string; label: string; href: string };
export const RECENT_JUMPS_KEY = "shepherdstudy.recentJumps.v1";
type JumpStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const QUICK_LINKS: QuickJumpAction[] = [
  ["read", "Read Scripture"], ["search", "Search Scripture"], ["explore", "Explore Knowledge Tree"],
  ["compare", "Compare translations"], ["word-lens", "Interlinear"], ["word-analytics", "Hebrew & Greek Lexicon"]
].map(([path, label]) => ({ id: path, label, href: `/${path}` }));

/** No requests, timers, or browser state: the complete result set is immediate. */
export function buildQuickJumpActions(input: string): QuickJumpAction[] {
  const query = input.trim().slice(0, 160);
  if (!query) return QUICK_LINKS.map((action) => ({ ...action }));
  const parsed = parseBibleSearchQuery(query);
  if (parsed.mode === "reference") {
    const book = getBibleBook(parsed.reference.book);
    if (book && parsed.reference.chapter <= book.chapters) {
      const { chapter, verseStart, verseEnd } = parsed.reference;
      const reference = `${book.name} ${chapter}${verseStart ? `:${verseStart}${verseEnd ? `-${verseEnd}` : ""}` : ""}`;
      const params = new URLSearchParams({ ref: reference, translation: "web" });
      return [
        { id: "open", label: `Open ${reference}`, href: verseStart ? buildPassagePath(reference, "web")! : getScriptureEntryPath(reference, "web")! },
        { id: "compare", label: `Compare ${reference}`, href: `/compare?${params}` },
        { id: "interlinear", label: `Interlinear ${reference}`, href: `/word-lens?${params}` },
        { id: "study", label: `Study ${reference}`, href: `/study?${params}` }
      ];
    }
  }
  if (parsed.mode === "strong" && parsed.strong) {
    const code = parsed.strong;
    return [
      { id: "lexicon", label: `Open Lexicon & Concordance (${code})`, href: `/word-analytics?${new URLSearchParams({ query: code })}` },
      { id: "search", label: `Search Scripture (${code})`, href: getScriptureEntryPath(code, "web")! }
    ];
  }
  const prefix = query.toLowerCase().replace(/\./g, "").replace(/\s+/g, " ");
  const books = BIBLE_BOOKS.filter((book) => book.name.toLowerCase().startsWith(prefix) ||
    book.name.toLowerCase().replace(/^[1-3] /, "").startsWith(prefix)).slice(0, 5);
  if (books.length) return books.map((book) => ({
    id: book.slug, label: `Open ${book.name} 1`, href: getScriptureEntryPath(`${book.name} 1`, "web")!
  }));
  return [
    { id: "search", label: `Search Scripture for “${query}”`, href: getScriptureEntryPath(query, "web")! },
    { id: "lexicon", label: `Search Hebrew & Greek Lexicon for “${query}”`, href: `/word-analytics?${new URLSearchParams({ q: query })}` },
    { id: "explore", label: "Explore Knowledge Tree", href: "/explore" },
    { id: "study", label: `Ask Study about “${query}”`, href: `/study?${new URLSearchParams({ prompt: query })}` }
  ];
}

function sanitizeRecentJumps(value: unknown): QuickJumpAction[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: QuickJumpAction[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object" || typeof item.label !== "string" || !item.label.trim() || item.label.length > 240 ||
      typeof item.href !== "string" || item.href.length > 1200 || /[\\\p{Cc}]/u.test(item.href)) continue;
    // Persisted JSON is untrusted. Only internal study destinations can be replayed.
    const path = item.href.split(/[?#]/)[0];
    if (!/^\/(?:read|search|explore|compare|word-lens|word-analytics|study|passage\/[a-z0-9-]+\/\d+)$/.test(path) || seen.has(item.href)) continue;
    seen.add(item.href);
    result.push({ id: `recent-${result.length}`, label: item.label, href: item.href });
    if (result.length === 5) break;
  }
  return result;
}

export function loadRecentJumps(storage?: JumpStorage): QuickJumpAction[] {
  try {
    const raw = (storage ?? window.localStorage).getItem(RECENT_JUMPS_KEY);
    return sanitizeRecentJumps(raw ? JSON.parse(raw) : null);
  } catch { return []; }
}

export function rememberJump(action: QuickJumpAction, storage?: JumpStorage): QuickJumpAction[] {
  const recent = sanitizeRecentJumps([action, ...loadRecentJumps(storage)]);
  try { (storage ?? window.localStorage).setItem(RECENT_JUMPS_KEY, JSON.stringify(recent)); } catch { /* Local only. */ }
  return recent;
}

export function clearRecentJumps(storage?: JumpStorage): void {
  try { (storage ?? window.localStorage).removeItem(RECENT_JUMPS_KEY); } catch { /* Local only. */ }
}
