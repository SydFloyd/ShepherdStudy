import type { BibleSourceInfo } from "@/lib/bible";

export const CROSS_REFERENCE_ATTRIBUTION = {
  source: "OpenBible.info",
  license: "CC-BY",
  url: "https://www.openbible.info/labs/cross-references/"
} as const;

export type CrossReferenceMeta = {
  schemaVersion: 1;
  source: string;
  license: typeof CROSS_REFERENCE_ATTRIBUTION.license;
  sourceDate: string;
  verseCount: number;
  coveredVerseCount: number;
  edgeCount: number;
  maxPerVerse: number;
};

export type CrossReference = {
  reference: string;
  book: string;
  chapter: number;
  chapterEnd?: number;
  verseStart: number;
  verseEnd: number;
  votes: number;
  chapterPath: string;
  compareHref: string;
  wordLensHref: string;
  studyHref: string;
};

export type CrossReferenceResult = {
  reference: string;
  total: number;
  items: CrossReference[];
};

export type CrossReferencePreviewTranslation = "web" | "kjv" | "asv";

export type CrossReferencesResponse = Omit<CrossReferenceResult, "items"> & {
  previewTranslation: CrossReferencePreviewTranslation;
  previewSource: BibleSourceInfo;
  previewNotice: string | null;
  attribution: typeof CROSS_REFERENCE_ATTRIBUTION;
  items: Array<CrossReference & { text: string | null }>;
};
