"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

import {
  applyReadingPreferences, DEFAULT_READING_PREFERENCES, loadReadingPreferences,
  resetReadingPreferences, saveReadingPreferences, type ReadingPreferences
} from "@/lib/reading-preferences";

const ReadingPreferencesContext = createContext<{
  preferences: ReadingPreferences;
  updatePreferences: (changes: Partial<ReadingPreferences>) => void;
  resetPreferences: () => void;
} | null>(null);

export function ReadingPreferencesProvider({ children }: { children: ReactNode }) {
  const [preferences, setPreferences] = useState<ReadingPreferences>({ ...DEFAULT_READING_PREFERENCES });
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setPreferences(loadReadingPreferences());
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    applyReadingPreferences(preferences, document.documentElement);
    saveReadingPreferences(preferences);
  }, [preferences, hydrated]);

  return <ReadingPreferencesContext.Provider value={{
    preferences,
    updatePreferences: (changes) => setPreferences((current) => ({ ...current, ...changes })),
    resetPreferences: () => setPreferences(resetReadingPreferences())
  }}>{children}</ReadingPreferencesContext.Provider>;
}

export function useReadingPreferences() {
  const context = useContext(ReadingPreferencesContext);
  if (!context) throw new Error("Reading preferences require ReadingPreferencesProvider.");
  return context;
}
