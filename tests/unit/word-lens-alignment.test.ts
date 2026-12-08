import { computeAlignmentSummary, reconcileWordLensRows, type WordLensGlossSource } from "@/lib/word-lens-alignment";

const sourceWords = [{ position: 1 }, { position: 2 }, { position: 3 }];
const lexiconGlosses = new Map([[1, "a word"], [2, "  beginning  "], [3, "-"]]);

describe("reconcileWordLensRows", () => {
  it("preserves every source token in source order with explicit gloss provenance", () => {
    expect(reconcileWordLensRows({
      sourceWords,
      aiRows: [{ position: 1, aiTranslation: "  the\n Word  ", note: " A  nuance. " }],
      lexiconGlosses
    })).toEqual([
      { position: 1, aiTranslation: "the Word", note: "A nuance.", glossSource: "ai_aligned" },
      { position: 2, aiTranslation: "beginning", note: "", glossSource: "lexicon_fallback" },
      { position: 3, aiTranslation: "", note: "", glossSource: "unmapped" }
    ]);
  });

  it("rejects conflicting duplicates and out-of-range or fractional positions", () => {
    const rows = reconcileWordLensRows({
      sourceWords,
      aiRows: [
        { position: 1, aiTranslation: "first", note: "Discard me" },
        { position: 1, aiTranslation: "second", note: "Discard me too" },
        ...[0, -1, 4, 1.5, NaN, Infinity].map((position) => ({ position, aiTranslation: "invalid" })),
        { position: 2, aiTranslation: "valid" }
      ],
      lexiconGlosses
    });
    expect(rows).toHaveLength(3);
    expect(rows[0]).toEqual({ position: 1, aiTranslation: "a word", note: "", glossSource: "lexicon_fallback" });
    expect(rows[1]).toMatchObject({ aiTranslation: "valid", glossSource: "ai_aligned" });
    expect(JSON.stringify(rows)).not.toMatch(/invalid|Discard/);
  });

  it.each(["", " ", "-", "—", "N/A", " n/a ", "none", "NONE", "null", "unknown"])("strips placeholder %j from both AI and lexicon glosses", (placeholder) => {
    expect(reconcileWordLensRows({
      sourceWords: [{ position: 1 }, { position: 2 }],
      aiRows: [{ position: 1, aiTranslation: placeholder }, { position: 2, aiTranslation: placeholder }],
      lexiconGlosses: new Map([[1, "word"], [2, placeholder]])
    }).map((row) => [row.aiTranslation, row.glossSource])).toEqual([["word", "lexicon_fallback"], ["", "unmapped"]]);
  });

  it("uses actual source positions rather than array indexes without mutating inputs", () => {
    const words = Object.freeze([Object.freeze({ position: 7 }), Object.freeze({ position: 2 })]);
    expect(reconcileWordLensRows({ sourceWords: words, aiRows: [], lexiconGlosses: new Map() }).map((row) => row.position)).toEqual([7, 2]);
  });
});

const gloss = (aiTranslation: string, glossSource: WordLensGlossSource = "ai_aligned") => ({ aiTranslation, glossSource });

describe("computeAlignmentSummary", () => {
  it("counts distinct target tokens once, excluding lexical fallbacks and hallucinated tokens", () => {
    expect(computeAlignmentSummary([
      gloss("the WORD"), gloss("Word, word"), gloss("missing"), gloss("beginning", "lexicon_fallback"), gloss("", "unmapped")
    ], "In the beginning, the Word.")).toEqual({
      totalTokens: 5, aiAlignedCount: 3, lexiconFallbackCount: 1, unmappedCount: 1,
      matchedTargetTokens: 2, targetTokenCount: 4, targetMatchRatio: 0.5
    });
  });

  it.each([
    ["En el principio, la Palabra.", "PRINCIPIO palabra", 2, 5],
    ["Ἐν ἀρχῇ ἦν ὁ λόγος.", "ἀρχῇ λόγος", 2, 5],
    ["בְּרֵאשִׁית בָּרָא אֱלֹהִים", "בראשית אלהים", 2, 3],
    ["فِي الْبَدْءِ كَانَ الْكَلِمَةُ", "الْبَدْءِ الْكَلِمَةُ", 2, 4],
    ["В начале было Слово", "начале слово", 2, 4],
    ["太初有道，道與神同在。", "太初 道", 3, 8],
    ["태초에 말씀이 계시니라", "말씀이", 1, 3]
  ])("handles Unicode scripts in %s", (target, translation, matched, total) => {
    expect(computeAlignmentSummary([gloss(translation)], target)).toMatchObject({
      matchedTargetTokens: matched, targetTokenCount: total, targetMatchRatio: matched / total
    });
  });

  it("normalizes composed accents and numbers, with bounded empty/full ratios", () => {
    expect(computeAlignmentSummary([gloss("cafe\u0301 123")], "Café 123!").targetMatchRatio).toBe(1);
    expect(computeAlignmentSummary([], "— !")).toMatchObject({ totalTokens: 0, targetTokenCount: 0, targetMatchRatio: 0 });
    expect(computeAlignmentSummary([gloss("a a a extra")], "A a").targetMatchRatio).toBe(1);
  });
});
