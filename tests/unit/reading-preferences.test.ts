import {
  applyReadingPreferences, DEFAULT_READING_PREFERENCES, loadReadingPreferences,
  READING_PREFERENCES_KEY, resetReadingPreferences, sanitizeReadingPreferences, saveReadingPreferences
} from "@/lib/reading-preferences";

function localStorageFixture(raw?: string) {
  const items = new Map(raw === undefined ? [] : [[READING_PREFERENCES_KEY, raw]]);
  return {
    getItem: vi.fn((key: string) => items.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => { items.set(key, value); }),
    removeItem: vi.fn((key: string) => { items.delete(key); })
  };
}

describe("local reading preferences", () => {
  it("defaults to calm, paragraph-based Scripture reading", () => {
    expect(loadReadingPreferences(localStorageFixture())).toEqual({
      theme: "parchment", fontSize: "md", fontFamily: "serif", layout: "paragraph", verseNumbers: "show"
    });
  });

  it.each(["{broken", "null", "[]", '"dark"', "42"])("recovers from malformed stored data: %s", (raw) => {
    expect(loadReadingPreferences(localStorageFixture(raw))).toEqual(DEFAULT_READING_PREFERENCES);
  });

  it("keeps valid fields and drops unknown or invalid values", () => {
    expect(sanitizeReadingPreferences({ theme: "dark", fontSize: "huge", fontFamily: null, layout: "verse-per-line", verseNumbers: false, tracking: true })).toEqual({
      ...DEFAULT_READING_PREFERENCES, theme: "dark", layout: "verse-per-line"
    });
    expect(sanitizeReadingPreferences({ theme: "high-contrast", fontSize: "xl", fontFamily: "sans", verseNumbers: "hide" })).toEqual({
      theme: "high-contrast", fontSize: "xl", fontFamily: "sans", layout: "paragraph", verseNumbers: "hide"
    });
  });

  it("round-trips all preferences using only the versioned storage key", () => {
    const storage = localStorageFixture();
    const preferences = { ...DEFAULT_READING_PREFERENCES, theme: "dark" as const, fontSize: "lg" as const, fontFamily: "sans" as const, layout: "verse-per-line" as const, verseNumbers: "hide" as const };
    saveReadingPreferences(preferences, storage);
    expect(loadReadingPreferences(storage)).toEqual(preferences);
    expect(storage.setItem).toHaveBeenCalledWith(READING_PREFERENCES_KEY, JSON.stringify(preferences));
  });

  it("applies every preference to the root DOM dataset while preserving other attributes", () => {
    const root: Pick<HTMLElement, "dataset"> = { dataset: { existing: "retained" } };
    applyReadingPreferences({ theme: "high-contrast", fontSize: "lg", fontFamily: "sans", layout: "verse-per-line", verseNumbers: "hide" }, root);
    expect(root.dataset).toEqual({ existing: "retained", theme: "high-contrast", fontSize: "lg", fontFamily: "sans", readingLayout: "verse-per-line", verseNumbers: "hide" });
    applyReadingPreferences(DEFAULT_READING_PREFERENCES, root);
    expect(root.dataset).toMatchObject({ theme: "parchment", fontSize: "md", fontFamily: "serif", readingLayout: "paragraph", verseNumbers: "show" });
  });

  it("resets stored preferences and returns a fresh copy of the defaults", () => {
    const storage = localStorageFixture('{"theme":"dark"}');
    const defaults = resetReadingPreferences(storage);
    expect(defaults).toEqual(DEFAULT_READING_PREFERENCES);
    expect(defaults).not.toBe(DEFAULT_READING_PREFERENCES);
    expect(storage.getItem(READING_PREFERENCES_KEY)).toBeNull();
    expect(loadReadingPreferences(storage)).toEqual(DEFAULT_READING_PREFERENCES);
  });

  it("survives denied reads, quota errors, and denied removal", () => {
    const fail = () => { throw new Error("Storage denied"); };
    const storage = { getItem: fail, setItem: fail, removeItem: fail };
    expect(loadReadingPreferences(storage)).toEqual(DEFAULT_READING_PREFERENCES);
    expect(() => saveReadingPreferences(DEFAULT_READING_PREFERENCES, storage)).not.toThrow();
    expect(resetReadingPreferences(storage)).toEqual(DEFAULT_READING_PREFERENCES);
  });

  it("survives the localStorage property itself throwing", () => {
    vi.stubGlobal("window", { get localStorage() { throw new Error("SecurityError"); } });
    try {
      expect(loadReadingPreferences()).toEqual(DEFAULT_READING_PREFERENCES);
      expect(() => saveReadingPreferences(DEFAULT_READING_PREFERENCES)).not.toThrow();
      expect(resetReadingPreferences()).toEqual(DEFAULT_READING_PREFERENCES);
    } finally { vi.unstubAllGlobals(); }
  });
});
