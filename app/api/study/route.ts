import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";

import { authOptions } from "@/lib/auth";
import {
  BibleSourceInfo,
  bibleTranslationIdSchema,
  DEFAULT_BIBLE_TRANSLATION,
  isTranslationCompatibleWithBook
} from "@/lib/bible";
import { resolvePassageFromBible } from "@/lib/bible-provider";
import { getBibleVersion } from "@/lib/bible-catalog";
import {
  BibleProviderError,
  bibleProviderErrorResponse,
  getBibleProviderPublicError
} from "@/lib/bible-provider-error";
import { getRequestMeta, logEvent } from "@/lib/logger";
import {
  EsvDisplayBudget,
  toEsvDisplaySelection
} from "@/lib/esv-compliance";
import { mapAiErrorToResponse } from "@/lib/openai-errors";
import { generateStudyRecommendations } from "@/lib/openai";
import { ensureKnowledgeTreeLoaded, getGroundedStudyCandidates } from "@/lib/knowledge-tree";
import { consumeQuota } from "@/lib/quota";
import { readJsonBody, requestBodyErrorResponse } from "@/lib/request-body";
import { getRequestId } from "@/lib/request-context";
import {
  extractScriptureReferencesFromText,
  hasMeaningfulPromptText,
  parseScriptureReference
} from "@/lib/scripture";
import {
  StudyMode,
  StudyPassageResult,
  StudyRecommendation
} from "@/lib/study-contract";
import { persistStudyTurn } from "@/lib/study-history";
import { captureServerException } from "@/lib/sentry";
import { resolveActiveUserId } from "@/lib/session-user";
import { trackUsageSuccess } from "@/lib/usage-tracking";

const inputSchema = z
  .object({
    passage: z.string().trim().max(120).optional().or(z.literal("")),
    passages: z
      .array(z.string().trim().min(1).max(120))
      .max(8)
      .optional()
      .default([]),
    prompt: z.string().trim().max(3000).optional().or(z.literal("")),
    history: z
      .array(
        z.object({
          role: z.enum(["user", "assistant"]),
          content: z.string().trim().min(1).max(4000)
        })
      )
      .max(200)
      .optional()
      .default([]),
    translation: bibleTranslationIdSchema.default(DEFAULT_BIBLE_TRANSLATION),
    threadId: z.string().trim().cuid().optional(),
    kind: z.enum(["prompt", "verse"]).optional(),
    userText: z.string().trim().max(4000).optional().or(z.literal("")),
    stream: z.boolean().optional().default(false)
  })
  .refine(
    (value) =>
      Boolean(
        value.passage?.trim() || value.prompt?.trim() || value.passages.length > 0
      ),
    {
    message: "Please provide a passage, a prompt, or both.",
    path: ["passage"]
    }
  );

function getStudyMode(input: {
  hasPassages: boolean;
  promptText?: string;
}): StudyMode {
  if (input.hasPassages && input.promptText) {
    return "passage_and_prompt";
  }
  if (input.hasPassages) {
    return "passage_only";
  }
  return "prompt_only";
}

function normalizeReferences(references: string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const item of references) {
    const reference = item.trim().replace(/\s+/g, " ");
    if (!reference) {
      continue;
    }

    const key = reference.toLowerCase();
    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    normalized.push(reference);
  }

  return normalized;
}

function getModeMetadata(mode: StudyMode): {
  modeName: string;
  assistantBehaviorName: string;
  effectivePrompt: string;
} {
  if (mode === "passage_only") {
    return {
      modeName: "Passage Companion",
      assistantBehaviorName: "Context & Companion",
      effectivePrompt:
        "Explain this passage in context and provide practical obedience applications."
    };
  }

  if (mode === "prompt_only") {
    return {
      modeName: "Topical Discovery",
      assistantBehaviorName: "Topical Scout",
      effectivePrompt: ""
    };
  }

  return {
    modeName: "Passage-Anchored Inquiry",
    assistantBehaviorName: "Triangulated Guidance",
    effectivePrompt: ""
  };
}

function buildInputPassagePayload(input: {
  reference: string;
  chapterReference: string;
  translation: string;
  translationName: string;
  source: BibleSourceInfo;
  verses: StudyPassageResult["verses"];
  chapterPath: string | null;
}): StudyPassageResult {
  return {
    origin: "input",
    reference: input.reference,
    chapterReference: input.chapterReference,
    translation: input.translation,
    translationName: input.translationName,
    source: input.source,
    verses: input.verses,
    chapterPath: input.chapterPath
  };
}

function getRecommendationTranslation(reference: string, translation: string): string {
  const parsed = parseScriptureReference(reference);
  if (!parsed) {
    return translation;
  }

  if (isTranslationCompatibleWithBook(translation, parsed.book)) {
    return translation;
  }

  if (translation === "uhb") {
    return "ugnt";
  }
  if (translation === "ugnt") {
    return "uhb";
  }

  return translation;
}

export async function POST(req: Request) {
  const requestId = await getRequestId();
  const requestMeta = getRequestMeta({
    requestId,
    route: "/api/study",
    method: req.method
  });

  function getStudyFailure(error: unknown) {
    if (error instanceof BibleProviderError) {
      logEvent("warn", "study.scripture_provider_unavailable", {
        ...requestMeta,
        provider: error.provider,
        providerStatus: error.status
      });
      const { message, status } = getBibleProviderPublicError(error);
      return { error: message, status };
    }

    const aiError = mapAiErrorToResponse(error);
    if (aiError) {
      logEvent("warn", "study.ai_upstream_error", {
        ...requestMeta,
        upstreamStatus: aiError.status,
        upstreamCode: aiError.code
      });
      return { error: aiError.message, status: aiError.status };
    }

    captureServerException(error, { route: "/api/study", requestId });
    logEvent("error", "study.failure", { ...requestMeta, error });
    return { error: "Unable to generate study recommendations right now.", status: 500 };
  }

  try {
    logEvent("info", "study.start", requestMeta);
    const json = await readJsonBody(req);
    const input = inputSchema.parse(json);
    const wantsStream = input.stream === true;
    const session = await getServerSession(authOptions);
    const userId = await resolveActiveUserId(session?.user?.id);
    const quotaDecision = await consumeQuota({
      request: req,
      userId,
      feature: "STUDY"
    });

    if (!quotaDecision.allowed) {
      logEvent("warn", "study.quota_block", {
        ...requestMeta,
        reason: quotaDecision.reason
      });
      return NextResponse.json(
        {
          error:
            quotaDecision.reason === "daily_limit"
              ? "Daily study limit reached. Please try again tomorrow."
              : "Too many study requests in a short period. Please wait and retry.",
          quota: quotaDecision
        },
        {
          status: 429,
          headers: { "Retry-After": String(quotaDecision.retryAfterSeconds) }
        }
      );
    }

    const selectedVersion = await getBibleVersion(input.translation);
    if (!selectedVersion) {
      return NextResponse.json(
        { error: "That Bible translation is not available." },
        { status: 400 }
      );
    }
    const selectedTranslation = selectedVersion.value;

    const normalizedPrompt = input.prompt?.trim() || "";
    const promptExtraction = extractScriptureReferencesFromText(normalizedPrompt);
    const normalizedPassages = normalizeReferences([
      ...input.passages,
      input.passage?.trim() || "",
      ...promptExtraction.references
    ]).slice(0, 8);
    const promptWithoutReferences = promptExtraction.residualText;
    const hasPromptText = hasMeaningfulPromptText(promptWithoutReferences);
    if (hasPromptText) await ensureKnowledgeTreeLoaded();
    const groundedCandidates = hasPromptText
      ? getGroundedStudyCandidates(normalizedPrompt)
      : undefined;
    const relatedNeighborhoods = groundedCandidates?.neighborhoods;
    const mode = getStudyMode({
      hasPassages: normalizedPassages.length > 0,
      promptText: hasPromptText ? promptWithoutReferences : undefined
    });
    const modeMeta = getModeMetadata(mode);
    const effectivePrompt =
      mode === "passage_only" ? modeMeta.effectivePrompt : normalizedPrompt;

    const inputPassages: StudyPassageResult[] = [];
    let firstResolutionFailure: {
      message: string;
      status: number;
    } | null = null;

    const passageResolutions = await Promise.all(
      normalizedPassages.map((reference) =>
        resolvePassageFromBible({
          reference,
          translation: selectedTranslation
        })
      )
    );

    for (const resolution of passageResolutions) {

      if (!resolution.ok) {
        if (!firstResolutionFailure) {
          firstResolutionFailure = {
            message: resolution.message,
            status: resolution.reason === "invalid_reference" ? 400 : 404
          };
        }
        continue;
      }

      inputPassages.push(
        buildInputPassagePayload({
          reference: resolution.resolvedReference,
          chapterReference: resolution.chapterReference,
          translation: resolution.source.translation,
          translationName: resolution.translationName,
          source: resolution.source,
          verses: resolution.selectedVerses,
          chapterPath: resolution.chapterPath
        })
      );
    }

    if (normalizedPassages.length > 0 && inputPassages.length === 0) {
      return NextResponse.json(
        { error: firstResolutionFailure?.message ?? "Unable to resolve passages." },
        { status: firstResolutionFailure?.status ?? 404 }
      );
    }

    const esvDisplayBudget = new EsvDisplayBudget();
    for (const passage of inputPassages) {
      await esvDisplayBudget.assert(toEsvDisplaySelection(passage));
    }

    const completeStudy = async (onAnswerDelta?: (text: string) => void, signal?: AbortSignal) => {
      let passagesPayload = inputPassages;
      let passagePayload = passagesPayload[0] ?? null;
      let providerNotice: string | undefined;
      const response = await generateStudyRecommendations({
        mode,
        passage: passagesPayload[0]?.reference,
        passages: passagesPayload.map((item) => item.reference),
        prompt: effectivePrompt,
        history: input.history,
        tier: quotaDecision.tier,
        groundedCandidates,
        ...(onAnswerDelta ? { onAnswerDelta, signal } : {})
      });
      signal?.throwIfAborted();

      if (passagesPayload.length === 0 && response.recommendations.length > 0) {
        for (const recommendation of response.recommendations) {
          signal?.throwIfAborted();
          let anchor;
          try {
            anchor = await resolvePassageFromBible({
              reference: recommendation.reference,
              translation: selectedTranslation
            });
          } catch (error) {
            if (error instanceof BibleProviderError) {
              providerNotice ??= getBibleProviderPublicError(error).message;
              continue;
            }
            throw error;
          }
          if (!anchor.ok) {
            continue;
          }

          const verses = anchor.parsed.verseStart
            ? anchor.selectedVerses
            : anchor.chapterVerses.slice(0, 12);
          await esvDisplayBudget.assert(
            toEsvDisplaySelection({
              translation: anchor.source.translation,
              source: anchor.source,
              reference: anchor.resolvedReference,
              verses
            })
          );

          passagesPayload = [
            {
            origin: "anchor",
            reference: anchor.resolvedReference,
            chapterReference: anchor.chapterReference,
            translation: anchor.source.translation,
            translationName: anchor.translationName,
            source: anchor.source,
            verses,
            chapterPath: anchor.chapterPath,
            excerpted: !anchor.parsed.verseStart
          }
          ];
          passagePayload = passagesPayload[0];
          break;
        }
      }

      signal?.throwIfAborted();
      const normalizedAnchorReferences = new Set(
        passagesPayload.map((item) =>
          item.reference.trim().replace(/\s+/g, " ").toLowerCase()
        )
      );
      const filteredRecommendations = response.recommendations.filter((item) => {
        if (normalizedAnchorReferences.size === 0) {
          return true;
        }
        const normalizedReference = item.reference
          .trim()
          .replace(/\s+/g, " ")
          .toLowerCase();
        return !normalizedAnchorReferences.has(normalizedReference);
      });
      const recommendations = (await Promise.all(
        filteredRecommendations.map(async (item) => {
          const selectionTranslation = getRecommendationTranslation(
            item.reference,
            selectedTranslation
          );
          let preview;
          try {
            preview = await resolvePassageFromBible({
              reference: item.reference,
              translation: selectionTranslation
            });
          } catch (error) {
            if (error instanceof BibleProviderError) {
              providerNotice ??= getBibleProviderPublicError(error).message;
              return {
                reference: item.reference,
                translation: selectedVersion.value,
                translationName: selectedVersion.title,
                source: {
                  translation: selectedVersion.value,
                  provider: selectedVersion.provider,
                  providerId: selectedVersion.providerId,
                  title: selectedVersion.title,
                  vernacularTitle: selectedVersion.vernacularTitle,
                  languageName: selectedVersion.languageName,
                  languageIso: selectedVersion.languageIso,
                  script: selectedVersion.script,
                  direction: selectedVersion.direction,
                  year: selectedVersion.year,
                  copyright: selectedVersion.copyright
                }
              };
            }
            throw error;
          }

          if (!preview.ok) {
            return null;
          }

          const previewText =
            preview.selectedVerses[0]?.text ?? preview.chapterVerses[0]?.text ?? "";

          return {
            reference: preview.resolvedReference,
            preview: previewText,
            translation: preview.source.translation,
            translationName: preview.translationName,
            source: preview.source
          };
        })
      )).filter((item) => item !== null) as StudyRecommendation[];

      for (const recommendation of recommendations) {
        if (!recommendation.preview) {
          continue;
        }
        const parsedRecommendation = parseScriptureReference(
          recommendation.reference
        );
        const allowed = await esvDisplayBudget.reserve(
          toEsvDisplaySelection({
            translation: recommendation.translation ?? selectedTranslation,
            source: recommendation.source,
            reference: recommendation.reference,
            verses: parsedRecommendation
              ? [{ verse: parsedRecommendation.verseStart ?? 1 }]
              : []
          })
        );
        if (!allowed) {
          recommendation.preview = undefined;
          recommendation.previewRestricted = true;
          providerNotice ??=
            "Some ESV previews were hidden to keep this page within Crossway's usage limits.";
        }
      }

      const legacyPassagePayload =
        selectedVersion.provider === "esv" ? null : passagePayload;

      let thread: {
        id: string;
        title: string;
        translation: string | null;
        archivedAt: string | null;
        updatedAt: string;
      } | null = null;

      signal?.throwIfAborted();
      if (userId) {
        const turnKind = input.kind ?? (mode === "passage_only" ? "verse" : "prompt");
        const selectedReferenceText =
          passagesPayload.length > 0
            ? passagesPayload.map((item) => item.reference).join("; ")
            : normalizedPassages.join("; ");
        const userText =
          input.userText?.trim() ||
          (turnKind === "verse"
            ? `Selected verse${passagesPayload.length > 1 ? "s" : ""}: ${selectedReferenceText || "Unknown passage"}`
            : normalizedPrompt || selectedReferenceText || "Study prompt");

        thread = await persistStudyTurn({
          userId,
          threadId: input.threadId,
          kind: turnKind,
          userText,
          passage: passagesPayload[0]?.reference ?? normalizedPassages[0],
          passages:
            passagesPayload.length > 0
              ? passagesPayload.map((item) => item.reference)
              : normalizedPassages,
          translation: selectedTranslation,
          response: {
            mode,
            modeName: modeMeta.modeName,
            assistantBehaviorName: modeMeta.assistantBehaviorName,
            answer: response.answer,
            context: "",
            relevance: "",
            recommendations,
            relatedNeighborhoods,
            providerNotice,
            passages: passagesPayload,
            passage: legacyPassagePayload,
            saved: true
          }
        });
      }

      const payload = {
        mode,
        modeName: modeMeta.modeName,
        assistantBehaviorName: modeMeta.assistantBehaviorName,
        answer: response.answer,
        context: "",
        relevance: "",
        recommendations,
        relatedNeighborhoods,
        providerNotice,
        passages: passagesPayload,
        passage: legacyPassagePayload,
        quota: quotaDecision,
        saved: Boolean(thread),
        thread:
          thread && {
            id: thread.id,
            title: thread.title,
            archivedAt: thread.archivedAt,
            updatedAt: thread.updatedAt
          }
      };

      logEvent("info", "study.ok", {
        ...requestMeta,
        mode,
        passages: passagesPayload.length,
        recommendations: recommendations.length,
        saved: Boolean(thread)
      });

      await trackUsageSuccess({
        request: req,
        feature: "STUDY",
        pagePath: "/study",
        apiRoute: "/api/study",
        action: "submit",
        userId,
        requestId
      });

      return payload;
    };

    if (!wantsStream) return NextResponse.json(await completeStudy());

    const encoder = new TextEncoder();
    const cancellation = new AbortController();
    const signal = AbortSignal.any([req.signal, cancellation.signal]);
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        function send(event: string, data: unknown) {
          if (!signal.aborted) {
            controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
          }
        }

        try {
          signal.throwIfAborted();
          send("meta", {
            mode,
            modeName: modeMeta.modeName,
            assistantBehaviorName: modeMeta.assistantBehaviorName,
            passages: inputPassages,
            relatedNeighborhoods
          });
          const payload = await completeStudy((text) => send("delta", { text }), signal);
          send("done", payload);
        } catch (error) {
          if (!signal.aborted) send("error", getStudyFailure(error));
        } finally {
          if (!cancellation.signal.aborted) controller.close();
        }
      },
      cancel(reason) {
        cancellation.abort(reason);
      }
    });

    return new Response(body, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no"
      }
    });
  } catch (error) {
    const bodyErrorResponse = requestBodyErrorResponse(error);
    if (bodyErrorResponse) {
      return bodyErrorResponse;
    }

    if (error instanceof z.ZodError) {
      logEvent("warn", "study.invalid_input", requestMeta);
      return NextResponse.json(
        { error: "Invalid study request. Provide a passage, a prompt, or both." },
        { status: 400 }
      );
    }

    const failure = getStudyFailure(error);
    if (error instanceof BibleProviderError) return bibleProviderErrorResponse(error);
    return NextResponse.json({ error: failure.error }, { status: failure.status });
  }
}
