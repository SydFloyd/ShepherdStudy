export type WordLensGlossSource = "ai_aligned" | "lexicon_fallback" | "unmapped";

export type WordLensAlignmentSummary = {
  totalTokens: number;
  aiAlignedCount: number;
  lexiconFallbackCount: number;
  unmappedCount: number;
  matchedTargetTokens: number;
  targetTokenCount: number;
  targetMatchRatio: number;
};

export type WordLensAiRow = {
  position: number;
  aiTranslation: string;
  note?: string;
};

export type WordLensAlignedRow = {
  position: number;
  aiTranslation: string;
  note: string;
  glossSource: WordLensGlossSource;
};

function sanitizeGloss(value: string | null | undefined): string {
  const cleaned = value?.replace(/\s+/gu, " ").trim() ?? "";
  return /^(?:[-–—?]+|n\s*\/\s*a|none|null|undefined|unknown|not available)$/iu.test(cleaned)
    ? ""
    : cleaned;
}

/** Preserve source order and coverage; discard every conflicting duplicate AI position. */
export function reconcileWordLensRows(input: {
  sourceWords: ReadonlyArray<{ position: number }>;
  aiRows: ReadonlyArray<WordLensAiRow>;
  lexiconGlosses: ReadonlyMap<number, string | null | undefined>;
}): WordLensAlignedRow[] {
  const positions = new Set(input.sourceWords.map((word) => word.position));
  const byPosition = new Map<number, WordLensAiRow>();
  const duplicates = new Set<number>();

  for (const row of input.aiRows) {
    if (!Number.isSafeInteger(row.position) || !positions.has(row.position)) continue;
    if (byPosition.has(row.position)) duplicates.add(row.position);
    byPosition.set(row.position, row);
  }

  return input.sourceWords.map(({ position }) => {
    const aiRow = duplicates.has(position) ? undefined : byPosition.get(position);
    const aiGloss = sanitizeGloss(aiRow?.aiTranslation);
    const lexiconGloss = sanitizeGloss(input.lexiconGlosses.get(position));
    return {
      position,
      // Retain this legacy field for clients, even when the gloss is lexical.
      aiTranslation: aiGloss || lexiconGloss,
      note: aiRow?.note?.replace(/\s+/gu, " ").trim() ?? "",
      glossSource: aiGloss ? "ai_aligned" : lexiconGloss ? "lexicon_fallback" : "unmapped"
    };
  });
}

function targetTokens(text: string): Set<string> {
  const normalized = text.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "");
  // Han and kana often have no spaces. Use individual characters consistently in
  // both glosses and verse text; other scripts use letter/number word runs.
  const spaced = normalized.replace(/([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])/gu, " $1 ");
  return new Set(spaced.match(/[\p{L}\p{N}]+/gu) ?? []);
}

/** Distinct, normalized lexical overlap only; this does not verify meaning or translation accuracy. */
export function computeAlignmentSummary(
  rows: ReadonlyArray<Pick<WordLensAlignedRow, "aiTranslation" | "glossSource">>,
  targetVerseText: string
): WordLensAlignmentSummary {
  const target = targetTokens(targetVerseText);
  const matched = new Set<string>();
  let aiAlignedCount = 0;
  let lexiconFallbackCount = 0;
  let unmappedCount = 0;
  for (const row of rows) {
    if (row.glossSource === "ai_aligned") {
      aiAlignedCount += 1;
      for (const token of targetTokens(row.aiTranslation)) {
        if (target.has(token)) matched.add(token);
      }
    } else if (row.glossSource === "lexicon_fallback") {
      lexiconFallbackCount += 1;
    } else {
      unmappedCount += 1;
    }
  }
  return {
    totalTokens: rows.length,
    aiAlignedCount,
    lexiconFallbackCount,
    unmappedCount,
    matchedTargetTokens: matched.size,
    targetTokenCount: target.size,
    targetMatchRatio: target.size ? matched.size / target.size : 0
  };
}
