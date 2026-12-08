export type ReadingPreferences = {
  theme: "parchment" | "dark" | "high-contrast";
  fontSize: "sm" | "md" | "lg" | "xl";
  fontFamily: "serif" | "sans";
  layout: "paragraph" | "verse-per-line";
  verseNumbers: "show" | "hide";
};

export const READING_PREFERENCES_KEY = "shepherdstudy.readingPrefs.v1";
export const DEFAULT_READING_PREFERENCES: Readonly<ReadingPreferences> = Object.freeze({
  theme: "parchment", fontSize: "md", fontFamily: "serif", layout: "paragraph", verseNumbers: "show"
});

type PreferenceStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const OPTIONS = {
  theme: ["parchment", "dark", "high-contrast"],
  fontSize: ["sm", "md", "lg", "xl"],
  fontFamily: ["serif", "sans"],
  layout: ["paragraph", "verse-per-line"],
  verseNumbers: ["show", "hide"]
} satisfies { [K in keyof ReadingPreferences]: readonly ReadingPreferences[K][] };

export function sanitizeReadingPreferences(value: unknown): ReadingPreferences {
  const result = { ...DEFAULT_READING_PREFERENCES };
  if (!value || typeof value !== "object" || Array.isArray(value)) return result;
  for (const key of Object.keys(OPTIONS) as Array<keyof ReadingPreferences>) {
    const candidate = (value as Record<string, unknown>)[key];
    if (typeof candidate === "string" && (OPTIONS[key] as readonly string[]).includes(candidate)) {
      Object.assign(result, { [key]: candidate });
    }
  }
  return result;
}

export function loadReadingPreferences(storage?: PreferenceStorage): ReadingPreferences {
  try {
    const raw = (storage ?? window.localStorage).getItem(READING_PREFERENCES_KEY);
    return sanitizeReadingPreferences(raw ? JSON.parse(raw) : null);
  } catch {
    return { ...DEFAULT_READING_PREFERENCES };
  }
}

export function saveReadingPreferences(preferences: ReadingPreferences, storage?: PreferenceStorage): void {
  try {
    (storage ?? window.localStorage).setItem(READING_PREFERENCES_KEY, JSON.stringify(sanitizeReadingPreferences(preferences)));
  } catch { /* Reading remains usable when browser storage is unavailable or full. */ }
}

export function resetReadingPreferences(storage?: PreferenceStorage): ReadingPreferences {
  try { (storage ?? window.localStorage).removeItem(READING_PREFERENCES_KEY); } catch { /* Local only. */ }
  return { ...DEFAULT_READING_PREFERENCES };
}

export function applyReadingPreferences(preferences: ReadingPreferences, root: Pick<HTMLElement, "dataset">): void {
  const safe = sanitizeReadingPreferences(preferences);
  Object.assign(root.dataset, {
    theme: safe.theme, fontSize: safe.fontSize, fontFamily: safe.fontFamily,
    readingLayout: safe.layout, verseNumbers: safe.verseNumbers
  });
}
