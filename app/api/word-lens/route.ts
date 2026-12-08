import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";

import { authOptions } from "@/lib/auth";
import {
  BibleSourceInfo,
  bibleTranslationIdSchema,
  DEFAULT_BIBLE_TRANSLATION
} from "@/lib/bible";
import {
  BibleProviderError,
  bibleProviderErrorResponse
} from "@/lib/bible-provider-error";
import { getRequestMeta, logEvent } from "@/lib/logger";
import { getAiModelForTier } from "@/lib/model-tier";
import { generateWordLensAnalysis, type WordLensAnalysisRow } from "@/lib/original-word-lens";
import { prisma } from "@/lib/prisma";
import { consumeQuota } from "@/lib/quota";
import { readJsonBody, requestBodyErrorResponse } from "@/lib/request-body";
import { getRequestId } from "@/lib/request-context";
import { captureServerException } from "@/lib/sentry";
import { isPrismaDatabaseUnavailableError } from "@/lib/prisma-errors";
import { extractStrongCandidates } from "@/lib/strongs";
import {
  computeAlignmentSummary,
  reconcileWordLensRows,
  type WordLensAlignmentSummary,
  type WordLensGlossSource
} from "@/lib/word-lens-alignment";
import {
  buildWordLensCacheKey,
  getWordLensPromptVersion,
  readWordLensCache,
  writeWordLensCache,
  writeWordLensCacheAlias
} from "@/lib/word-lens-cache";
import { buildWordLensLexicalPayload, type StrongLexicon, type WordLensPayload } from "@/lib/word-lens-lexical";
import {
  getWordLensCacheCoordinates,
  resolveWordLensContext,
  type WordLensResolvedContext
} from "@/lib/word-lens-data";
import { resolveActiveUserId } from "@/lib/session-user";
import { trackUsageSuccess } from "@/lib/usage-tracking";

const inputSchema = z.object({
  reference: z.string().trim().min(1).max(120),
  translation: bibleTranslationIdSchema.default(DEFAULT_BIBLE_TRANSLATION),
  mode: z.enum(["lexical", "ai"]).default("ai")
});

type WordLensMapPayload = {
  reference: string;
  translation: string;
  translationName: string;
  targetSource: BibleSourceInfo;
  selectedVerse: { verse: number; text: string };
  rows: Array<{ position: number; aiTranslation: string; glossSource: WordLensGlossSource }>;
  alignmentSummary: WordLensAlignmentSummary;
};

function withoutLicensedTargetText<
  T extends {
    targetSource: BibleSourceInfo;
    selectedVerse: { verse: number; text: string };
  }
>(payload: T): T {
  return payload.targetSource.provider === "esv"
    ? {
        ...payload,
        selectedVerse: { ...payload.selectedVerse, text: "" }
      }
    : payload;
}

async function hydrateCachedPayload(
  payload: WordLensPayload,
  input: z.infer<typeof inputSchema>
) {
  if (payload.targetSource.provider !== "esv" || payload.selectedVerse.text) {
    return payload;
  }
  const context = await resolveWordLensContext(input);
  if (!context.ok) {
    throw new BibleProviderError(
      context.error,
      "esv",
      "not_found",
      context.status
    );
  }
  return {
    ...payload,
    targetSource: context.data.targetSource,
    selectedVerse: context.data.selectedVerse
  };
}

const NOTE_GRAMMAR_RE =
  /\b(?:noun|verb|adjective|adverb|pronoun|preposition|conjunction|article|participle|infinitive|morph|morphology|part of speech|grammar|grammatical|syntax|nominative|genitive|dative|accusative|vocative|aorist|imperfect|perfect|pluperfect|subjunctive|indicative|imperative|person|singular|plural|tense|voice|mood|case|gender|number|state)\b/i;
const NOTE_CODE_RE = /\b(?:Gr|He)[,:][A-Za-z0-9,:;-]+\b/;
const NOTE_VALUE_RE =
  /\b(?:can mean|also mean|often rendered|better rendered|not just|not merely|title|name|idiom|metaphor|wordplay|echo|alludes?|nuance|sense|range|emphasis)\b/i;

function sanitizeNoteRows(rows: Array<{ position: number; note: string }>) {
  const seen = new Set<string>();
  const cleaned: Array<{ position: number; note: string }> = [];

  for (const row of rows) {
    const note = row.note.replace(/\s+/g, " ").trim();
    if (note.length < 24 || note.length > 160) {
      continue;
    }
    if (NOTE_GRAMMAR_RE.test(note) || NOTE_CODE_RE.test(note)) {
      continue;
    }
    if (!NOTE_VALUE_RE.test(note)) {
      continue;
    }
    const dedupeKey = note.toLowerCase();
    if (seen.has(dedupeKey)) {
      continue;
    }
    seen.add(dedupeKey);
    cleaned.push({ position: row.position, note });
  }

  return cleaned.slice(0, 1);
}

async function loadLexicon(context: WordLensResolvedContext): Promise<StrongLexicon[]> {
  const strongCodes = Array.from(new Set(context.sourceWords.flatMap((word) => extractStrongCandidates(word.strong))));
  if (!strongCodes.length) return [];
  try {
    return await prisma.bibleLexicon.findMany({
      where: { strong: { in: strongCodes } },
      select: { strong: true, lemma: true, translit: true, strongsDef: true, kjvDef: true }
    });
  } catch (error) {
    logEvent("warn", "word_lens.lexicon_lookup_failed", { reference: context.reference, error });
    return [];
  }
}

async function lexicalResponse(input: z.infer<typeof inputSchema>, userId: string | null) {
  const models = new Set([getAiModelForTier("ANONYMOUS")]);
  if (userId) {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { accountTier: true } });
    models.add(getAiModelForTier(user?.accountTier === "PAID" ? "PAID" : "FREE"));
  }
  const promptVersion = getWordLensPromptVersion();
  const coordinates = getWordLensCacheCoordinates(input);
  async function readAligned(coordinates: NonNullable<ReturnType<typeof getWordLensCacheCoordinates>>) {
    for (const model of models) {
      const cached = await readWordLensCache<WordLensPayload>({
        cacheKey: buildWordLensCacheKey({ kind: "full", ...coordinates, model, promptVersion })
      });
      if (cached?.rows.some((row) => row.glossSource === "ai_aligned")) return cached;
    }
    return null;
  }
  const cached = coordinates ? await readAligned(coordinates) : null;
  if (cached) return NextResponse.json({ ...await hydrateCachedPayload(cached, input), mode: "ai", cached: true });

  const result = await resolveWordLensContext(input);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  const context = result.data;
  const canonicalCached = await readAligned({ reference: context.reference, sourceTranslation: context.sourceTranslation as "uhb" | "ugnt", targetTranslation: context.translation });
  if (canonicalCached) return NextResponse.json({
    ...canonicalCached, targetSource: context.targetSource, selectedVerse: context.selectedVerse, mode: "ai", cached: true
  });
  const payload = buildWordLensLexicalPayload(context, await loadLexicon(context));
  return NextResponse.json({ ...payload, mode: "lexical", cached: false });
}

export async function POST(req: Request) {
  const requestId = await getRequestId();
  const requestMeta = getRequestMeta({
    requestId,
    route: "/api/word-lens",
    method: req.method
  });

  try {
    const input = inputSchema.parse(await readJsonBody(req));
    const session = await getServerSession(authOptions);
    const userId = await resolveActiveUserId(session?.user?.id);
    if (input.mode === "lexical") return await lexicalResponse(input, userId);

    const quotaDecision = await consumeQuota({
      request: req,
      userId,
      feature: "INTERLINEAR"
    });
    if (!quotaDecision.allowed) {
      return NextResponse.json(
        {
          error:
            quotaDecision.reason === "daily_limit"
              ? "Daily interlinear limit reached. Please try again tomorrow."
              : "Too many interlinear requests in a short period. Please wait and retry.",
          quota: quotaDecision
        },
        {
          status: 429,
          headers: { "Retry-After": String(quotaDecision.retryAfterSeconds) }
        }
      );
    }

    const model = getAiModelForTier(quotaDecision.tier);
    const promptVersion = getWordLensPromptVersion();
    const requestCacheCoordinates = getWordLensCacheCoordinates(input);
    const requestCacheKey = requestCacheCoordinates
      ? buildWordLensCacheKey({
          kind: "full",
          ...requestCacheCoordinates,
          model,
          promptVersion
        })
      : null;

    const cached = requestCacheKey
      ? await readWordLensCache<WordLensPayload>({ cacheKey: requestCacheKey })
      : null;
    if (cached) {
      const hydratedCached = await hydrateCachedPayload(cached, input);
      logEvent("info", "word_lens.cache_hit", {
        ...requestMeta,
        reference: requestCacheCoordinates?.reference
      });
      await trackUsageSuccess({
        request: req,
        feature: "WORD_LENS",
        pagePath: "/word-lens",
        apiRoute: "/api/word-lens",
        action: "analyze",
        userId,
        requestId
      });
      return NextResponse.json({
        ...hydratedCached,
        mode: "ai",
        quota: quotaDecision,
        cached: true
      });
    }

    const contextResult = await resolveWordLensContext(input);
    if (!contextResult.ok) {
      return NextResponse.json(
        { error: contextResult.error },
        { status: contextResult.status }
      );
    }

    const context = contextResult.data;
    const cacheKey = buildWordLensCacheKey({
      kind: "full",
      reference: context.reference,
      sourceTranslation: context.sourceTranslation,
      targetTranslation: context.translation,
      model,
      promptVersion
    });
    if (cacheKey !== requestCacheKey) {
      const canonicalCached = await readWordLensCache<WordLensPayload>({
        cacheKey
      });
      if (canonicalCached) {
        if (requestCacheKey) {
          await writeWordLensCacheAlias({
            cacheKey: requestCacheKey,
            canonicalCacheKey: cacheKey,
            kind: "full",
            reference: context.reference,
            sourceTranslation: context.sourceTranslation,
            targetTranslation: context.translation,
            model,
            promptVersion
          });
        }
        logEvent("info", "word_lens.canonical_cache_hit", {
          ...requestMeta,
          reference: context.reference
        });
        await trackUsageSuccess({
          request: req,
          feature: "WORD_LENS",
          pagePath: "/word-lens",
          apiRoute: "/api/word-lens",
          action: "analyze",
          userId,
          requestId
        });
        return NextResponse.json({
          ...canonicalCached,
          targetSource: context.targetSource,
          selectedVerse: context.selectedVerse,
          mode: "ai",
          quota: quotaDecision,
          cached: true
        });
      }
    }
    const mapCacheKey = buildWordLensCacheKey({
      kind: "map",
      reference: context.reference,
      sourceTranslation: context.sourceTranslation,
      targetTranslation: context.translation,
      model,
      promptVersion
    });
    const mapRequestCacheKey = requestCacheCoordinates
      ? buildWordLensCacheKey({
          kind: "map",
          ...requestCacheCoordinates,
          model,
          promptVersion
        })
      : null;

    const lexicalPayload = buildWordLensLexicalPayload(context, await loadLexicon(context));
    const wordsWithHints = context.sourceWords.map((word, index) => {
      return { ...word, lexiconHint: lexicalPayload.rows[index].aiTranslation };
    });

    logEvent("info", "word_lens.ai_input", {
      ...requestMeta,
      reference: context.reference,
      sourceTranslation: context.sourceTranslation,
      sourceWordCount: context.sourceWords.length,
      targetTranslation: context.translation
    });

    let analysisRows: WordLensAnalysisRow[] = [];
    try {
      analysisRows = await generateWordLensAnalysis({
        reference: context.reference,
        sourceTranslationName: context.sourceTranslationName,
        sourceVerseText: context.sourceText,
        targetTranslationName: context.translationName,
        targetVerseText: context.selectedVerse.text,
        targetLanguageName: context.targetSource.languageName,
        targetLanguageIso: context.targetSource.languageIso,
        targetDirection: context.targetSource.direction,
        words: wordsWithHints,
        model
      });
    } catch (error) {
      logEvent("warn", "word_lens.analysis_fallback", {
        ...requestMeta,
        reference: context.reference,
        error
      });
    }

    const reconciledRows = reconcileWordLensRows({
      sourceWords: context.sourceWords,
      aiRows: analysisRows,
      lexiconGlosses: new Map(wordsWithHints.map((word) => [word.position, word.lexiconHint]))
    });
    const noteRows = sanitizeNoteRows(reconciledRows);
    const mapByPosition = new Map(reconciledRows.map((row) => [row.position, row]));
    const notesByPosition = new Map(noteRows.map((row) => [row.position, row]));

    const rows = lexicalPayload.rows.map((row) => ({
      ...row,
      aiTranslation: mapByPosition.get(row.position)?.aiTranslation ?? row.aiTranslation,
      glossSource: mapByPosition.get(row.position)?.glossSource ?? row.glossSource,
      note: notesByPosition.get(row.position)?.note ?? ""
    }));
    const alignmentSummary = computeAlignmentSummary(rows, context.selectedVerse.text);
    const payload: WordLensPayload = { ...lexicalPayload, rows, alignmentSummary };

    await writeWordLensCache({
      cacheKey,
      kind: "full",
      reference: context.reference,
      sourceTranslation: context.sourceTranslation,
      targetTranslation: context.translation,
      model,
      promptVersion,
      payload: withoutLicensedTargetText(payload)
    });
    if (requestCacheKey && requestCacheKey !== cacheKey) {
      await writeWordLensCacheAlias({
        cacheKey: requestCacheKey,
        canonicalCacheKey: cacheKey,
        kind: "full",
        reference: context.reference,
        sourceTranslation: context.sourceTranslation,
        targetTranslation: context.translation,
        model,
        promptVersion
      });
    }

    const mapPayload: WordLensMapPayload = {
      reference: context.reference,
      translation: context.translation,
      translationName: context.translationName,
      targetSource: context.targetSource,
      selectedVerse: context.selectedVerse,
      rows: rows.map((row) => ({
        position: row.position,
        aiTranslation: row.aiTranslation,
        glossSource: row.glossSource
      })),
      alignmentSummary
    };
    await writeWordLensCache({
      cacheKey: mapCacheKey,
      kind: "map",
      reference: context.reference,
      sourceTranslation: context.sourceTranslation,
      targetTranslation: context.translation,
      model,
      promptVersion,
      payload: withoutLicensedTargetText(mapPayload)
    });
    if (mapRequestCacheKey && mapRequestCacheKey !== mapCacheKey) {
      await writeWordLensCacheAlias({
        cacheKey: mapRequestCacheKey,
        canonicalCacheKey: mapCacheKey,
        kind: "map",
        reference: context.reference,
        sourceTranslation: context.sourceTranslation,
        targetTranslation: context.translation,
        model,
        promptVersion
      });
    }

    logEvent("info", "word_lens.ai_output", {
      ...requestMeta,
      reference: context.reference,
      mapRowsCount: analysisRows.length,
      noteRowsCount: noteRows.length,
      finalRowsCount: rows.length
    });

    await trackUsageSuccess({
      request: req,
      feature: "WORD_LENS",
      pagePath: "/word-lens",
      apiRoute: "/api/word-lens",
      action: "analyze",
      userId,
      requestId
    });

    return NextResponse.json({
      ...payload,
      mode: "ai",
      quota: quotaDecision,
      cached: false
    });
  } catch (error) {
    const bodyErrorResponse = requestBodyErrorResponse(error);
    if (bodyErrorResponse) {
      return bodyErrorResponse;
    }

    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Invalid word-lens request." },
        { status: 400 }
      );
    }
    if (error instanceof BibleProviderError) {
      return bibleProviderErrorResponse(error);
    }
    if (isPrismaDatabaseUnavailableError(error)) {
      logEvent("warn", "word_lens.database_unavailable", { ...requestMeta, error });
      return NextResponse.json(
        { error: "Database temporarily unavailable. Please retry in a moment." },
        { status: 503 }
      );
    }
    captureServerException(error, {
      route: "/api/word-lens",
      requestId
    });
    logEvent("error", "word_lens.failure", { ...requestMeta, error });
    return NextResponse.json(
      { error: "Unable to build word lens right now." },
      { status: 500 }
    );
  }
}
