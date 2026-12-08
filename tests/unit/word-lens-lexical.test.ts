import { getLocalBibleVersion, toBibleSourceInfo } from "@/lib/bible";
import type { WordLensResolvedContext } from "@/lib/word-lens-data";
import { buildWordLensLexicalPayload } from "@/lib/word-lens-lexical";

function context(sourceTranslation = "ugnt"): WordLensResolvedContext {
  return {
    reference: "John 1:1", chapterReference: "John 1", translation: "web", translationName: "World English Bible",
    targetSource: toBibleSourceInfo(getLocalBibleVersion("web")!), selectedVerse: { verse: 1, text: "In the beginning was the Word." },
    sourceTranslation, sourceTranslationName: sourceTranslation.toUpperCase(), originalSource: toBibleSourceInfo(getLocalBibleVersion(sourceTranslation)!),
    sourceText: "ἀρχῇ λόγος", sourceWords: [
      { position: 1, text: "ἀρχῇ", lemma: "ἀρχή", strong: "G00746", morph: "Gr,N,,,,,DFS," },
      { position: 2, text: "λόγος", lemma: "λόγος", strong: "G3056", morph: "Gr,N,,,,,NMS," },
      { position: 3, text: "Ἐν", lemma: null, strong: null, morph: null }
    ], notice: null, previousReference: null, nextReference: "John 1:2"
  };
}

it("builds deterministic lexical rows, normalizes Strong's codes and parses Greek morphology", () => {
  const input = context();
  const lexicon = [
    { strong: "G746", lemma: "ἀρχή", translit: "archē", kjvDef: "  beginning ; origin", strongsDef: "A beginning, origin." },
    { strong: "G3056", lemma: "λόγος", translit: null, kjvDef: null, strongsDef: "word, speech; reason" }
  ];
  const payload = buildWordLensLexicalPayload(input, lexicon);
  expect(buildWordLensLexicalPayload(input, lexicon)).toEqual(payload);
  expect(payload.rows).toMatchObject([
    { position: 1, original: "ἀρχῇ", aiTranslation: "beginning", glossSource: "lexicon_fallback", transliteration: "archē", strongNormalized: "G746", note: "",
      partOfSpeech: "noun", gender: "feminine", number: "singular", state: "dative", long: "N,DFS", strongsDef: "A beginning, origin." },
    { position: 2, original: "λόγος", aiTranslation: "word", glossSource: "lexicon_fallback", transliteration: "logos", note: "" },
    { position: 3, original: "Ἐν", aiTranslation: "", glossSource: "unmapped", transliteration: "en", strongNormalized: null, note: "", long: "" }
  ]);
  expect(payload).not.toHaveProperty("sourceWords");
  expect(payload.nextReference).toBe("John 1:2");
  expect(payload.alignmentSummary).toEqual({ totalTokens: 3, aiAlignedCount: 0, lexiconFallbackCount: 2, unmappedCount: 1,
    matchedTargetTokens: 0, targetTokenCount: 5, targetMatchRatio: 0 });
});

it("builds Hebrew transliteration and morphology without a lexicon entry", () => {
  const input = context("uhb");
  input.sourceWords = [{ position: 4, text: "חֶסֶד", lemma: "חֶסֶד", strong: "H2617", morph: "He,Ncmsc" }];
  expect(buildWordLensLexicalPayload(input, []).rows[0]).toMatchObject({ position: 4, original: "חֶסֶד", transliteration: "chsd",
    glossSource: "unmapped", partOfSpeech: "noun", type: "c", gender: "masculine", number: "singular", state: "construct", long: "Ncmsc" });
});

it("keeps empty glosses unmapped and handles an empty source verse", () => {
  const input = context();
  const payload = buildWordLensLexicalPayload(input, [{ strong: "G746", lemma: "ἀρχή", translit: "", kjvDef: "", strongsDef: "definition" }]);
  expect(payload.rows[0]).toMatchObject({ glossSource: "unmapped", aiTranslation: "", strongsDef: "definition" });
  expect(buildWordLensLexicalPayload({ ...input, sourceWords: [] }, []).alignmentSummary.totalTokens).toBe(0);
});
