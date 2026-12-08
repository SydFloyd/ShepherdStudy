import type { BibleSourceInfo } from "@/lib/bible";

export type CompareColumn = {
  translation: string;
  translationName: string;
  source: BibleSourceInfo | null;
  verses: Array<{ verse: number; paragraph: number; text: string }>;
  unavailableReason?: string;
};

export type CompareResponse = {
  reference: string;
  previousReference: string | null;
  nextReference: string | null;
  columns: CompareColumn[];
  left: CompareColumn;
  right: CompareColumn;
};
