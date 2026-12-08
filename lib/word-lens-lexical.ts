import { extractStrongCandidates } from "@/lib/strongs";
import { computeAlignmentSummary, type WordLensGlossSource } from "@/lib/word-lens-alignment";
import type { WordLensResolvedContext } from "@/lib/word-lens-data";
import { parseMorphFields, transliterateToken } from "@/lib/word-lens-deterministic";

export type StrongLexicon = {
  strong: string;
  lemma: string;
  translit: string | null;
  strongsDef: string | null;
  kjvDef: string | null;
};

export function compactGloss(input: string | null | undefined): string {
  return input?.replace(/\s+/g, " ").split(/[;,.]/)[0]?.trim() ?? "";
}

/** Local lexical data only. Never generates or caches an AI alignment. */
export function buildWordLensLexicalPayload(context: WordLensResolvedContext, lexiconRows: readonly StrongLexicon[]) {
  const lexiconByStrong = new Map(lexiconRows.map((row) => [row.strong, row]));
  const rows = context.sourceWords.map((word) => {
    const strongNormalized = extractStrongCandidates(word.strong)[0] ?? null;
    const lexicon = strongNormalized ? lexiconByStrong.get(strongNormalized) : undefined;
    const gloss = compactGloss(lexicon?.kjvDef ?? lexicon?.strongsDef);
    return {
      position: word.position,
      original: word.text,
      aiTranslation: gloss,
      glossSource: (gloss ? "lexicon_fallback" : "unmapped") as WordLensGlossSource,
      transliteration: transliterateToken({ sourceTranslation: context.sourceTranslation, tokenText: word.text, lemma: word.lemma, lexiconTranslit: lexicon?.translit }),
      note: "",
      lemma: word.lemma,
      strong: word.strong,
      strongNormalized,
      strongsDef: lexicon?.strongsDef ?? "",
      kjvDef: lexicon?.kjvDef ?? "",
      morph: word.morph,
      ...parseMorphFields({ sourceTranslation: context.sourceTranslation, morph: word.morph })
    };
  });
  return {
    reference: context.reference,
    chapterReference: context.chapterReference,
    translation: context.translation,
    translationName: context.translationName,
    targetSource: context.targetSource,
    selectedVerse: context.selectedVerse,
    sourceTranslation: context.sourceTranslation,
    sourceTranslationName: context.sourceTranslationName,
    originalSource: context.originalSource,
    sourceText: context.sourceText,
    rows,
    alignmentSummary: computeAlignmentSummary(rows, context.selectedVerse.text),
    notice: context.notice,
    previousReference: context.previousReference,
    nextReference: context.nextReference
  };
}

export type WordLensPayload = ReturnType<typeof buildWordLensLexicalPayload>;
