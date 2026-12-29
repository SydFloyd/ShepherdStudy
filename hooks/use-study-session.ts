import { useCallback, useEffect, useRef, useState } from "react";

import { createSseEventParser } from "@/lib/ai-json-stream";
import { BibleTranslationId, isEsvTranslation } from "@/lib/bible";
import {
  PassagePreviewPayload,
  PendingStudyTurn,
  StudyTurn
} from "@/lib/study-client-contract";
import { buildHistory, parseJsonSafe } from "@/lib/study-client-utils";
import {
  extractScriptureReferencesFromText,
  hasMeaningfulPromptText
} from "@/lib/scripture";
import {
  hideEsvQuotations,
  StudyResponsePayload
} from "@/lib/study-contract";

type SubmitPromptInput = {
  translation: BibleTranslationId;
  entryInput: string;
};

type StudyStreamMeta = Pick<StudyResponsePayload, "passages" | "relatedNeighborhoods">;

class StudyRequestError extends Error {
  constructor(status: number, message: string) {
    super(`Study request failed (${status}): ${message}`);
  }
}

async function readStudyStream(response: Response, handlers: {
  onMeta: (meta: StudyStreamMeta) => void;
  onDelta: (text: string) => void;
}): Promise<StudyResponsePayload> {
  if (!response.body) throw new Error("Missing study response stream.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let result: StudyResponsePayload | undefined;
  const parser = createSseEventParser(({ event, data }) => {
    if (result) return;
    switch (event) {
      case "meta":
        handlers.onMeta(JSON.parse(data) as StudyStreamMeta);
        break;
      case "delta": {
        const { text } = JSON.parse(data) as { text: string };
        handlers.onDelta(text);
        break;
      }
      case "done":
        result = JSON.parse(data) as StudyResponsePayload;
        break;
      case "error": {
        const { error, status } = JSON.parse(data) as { error: string; status: number };
        throw new StudyRequestError(status, error);
      }
    }
  });

  try {
    while (!result) {
      const { value, done } = await reader.read();
      parser.push(decoder.decode(value, { stream: !done }));
      if (done) break;
    }
    if (!result) throw new Error("Study response stream ended early.");
    return result;
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export function useStudySession() {
  const [turns, setTurns] = useState<StudyTurn[]>([]);
  const [pendingTurn, setPendingTurn] = useState<PendingStudyTurn | null>(null);
  const [error, setError] = useState<string | null>(null);
  const activeRequest = useRef<AbortController | null>(null);
  const turnSequence = useRef(0);
  const isLoading = pendingTurn !== null;

  function cancelPendingStudy() {
    activeRequest.current?.abort();
  }

  useEffect(() => () => {
    const request = activeRequest.current;
    activeRequest.current = null;
    request?.abort();
  }, []);

  const resetStudy = useCallback(() => {
    const request = activeRequest.current;
    activeRequest.current = null;
    request?.abort();
    setPendingTurn(null);
    setTurns([]);
    setError(null);
  }, []);

  function buildPreviewPassage(
    preview: PassagePreviewPayload
  ): NonNullable<StudyResponsePayload["passage"]> {
    return {
      origin: "input",
      reference: preview.reference,
      chapterReference: preview.chapterReference,
      translation: preview.translation,
      translationName: preview.translationName,
      source: preview.source,
      verses: preview.verses,
      chapterPath: preview.chapterPath,
      excerpted: preview.excerpted
    };
  }

  async function loadPendingPassages(input: {
    pendingId: string;
    references: string[];
    translation: BibleTranslationId;
    signal: AbortSignal;
  }) {
    const pendingReferences = isEsvTranslation(input.translation)
      ? input.references.slice(0, 1)
      : input.references;
    const previews = await Promise.all(
      pendingReferences.map(async (reference) => {
        const response = await fetch("/api/passage-preview", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: input.signal,
          body: JSON.stringify({
            reference,
            translation: input.translation
          })
        });
        const data = (await parseJsonSafe(response)) as
          | (PassagePreviewPayload & { error?: undefined })
          | { error: string };

        if (!response.ok || "error" in data) {
          return null;
        }

        return buildPreviewPassage(data);
      })
    );

    const passages = previews.filter(
      (item): item is NonNullable<StudyResponsePayload["passage"]> => Boolean(item)
    );
    if (input.signal.aborted || passages.length === 0) {
      return;
    }

    setPendingTurn((current) =>
      current && current.id === input.pendingId
        ? {
            ...current,
            passages
          }
        : current
    );
  }

  async function executeStudyRequest(input: {
    translation: BibleTranslationId;
    passages: string[];
    prompt?: string;
    kind: "prompt" | "verse";
    userText: string;
  }) {
    if (activeRequest.current) return null;
    const request = new AbortController();
    const preview = new AbortController();
    activeRequest.current = request;
    const pendingId = `study-${++turnSequence.current}`;
    const hasInputPassages = input.passages.length > 0;
    setPendingTurn({
      id: pendingId,
      kind: input.kind,
      userText: input.userText,
      passages: [],
      hasInputPassages,
      streamedAnswer: "",
      isStreaming: true
    });
    if (isEsvTranslation(input.translation)) {
      setTurns((current) =>
        current.map((turn) => ({
          ...turn,
          response: hideEsvQuotations(turn.response)
        }))
      );
    }
    if (hasInputPassages) {
      void loadPendingPassages({
        pendingId,
        references: input.passages,
        translation: input.translation,
        signal: preview.signal
      }).catch(() => undefined);
    }

    setError(null);
    function updatePendingTurn(update: (current: PendingStudyTurn) => PendingStudyTurn) {
      setPendingTurn((current) => current?.id === pendingId ? update(current) : current);
    }

    try {
      const studyResponse = await fetch("/api/study", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "text/event-stream, application/json",
          "x-source-route": "/study"
        },
        signal: request.signal,
        body: JSON.stringify({
          translation: input.translation,
          passage: input.passages[0],
          passages: input.passages,
          prompt: input.prompt,
          history: buildHistory(turns),
          stream: true
        })
      });

      let studyData: StudyResponsePayload;
      if (studyResponse.ok && studyResponse.headers.get("content-type")?.includes("text/event-stream")) {
        studyData = await readStudyStream(studyResponse, {
          onMeta(meta) {
            preview.abort();
            updatePendingTurn((current) => ({
              ...current,
              passages: meta.passages ?? current.passages,
              relatedNeighborhoods: meta.relatedNeighborhoods
            }));
          },
          onDelta(text) {
            updatePendingTurn((current) => ({ ...current, streamedAnswer: current.streamedAnswer + text }));
          }
        });
      } else {
        const data = (await studyResponse.json()) as
          | (StudyResponsePayload & { error?: undefined })
          | { error: string };
        if (!studyResponse.ok || "error" in data) {
          throw new StudyRequestError(studyResponse.status, data.error ?? "Unable to generate recommendations.");
        }
        studyData = data;
      }

      if (activeRequest.current !== request) return null;
      if (request.signal.aborted) return false;
      if (typeof studyData?.answer !== "string" || !Array.isArray(studyData.recommendations)) {
        throw new Error("Invalid study response payload.");
      }

      setTurns((current) => [
        ...current.map((turn) => ({ ...turn, response: hideEsvQuotations(turn.response) })),
        { id: pendingId, kind: input.kind, userText: input.userText, response: studyData }
      ]);

      return true;
    } catch (failure) {
      if (activeRequest.current !== request) return null;
      if (!request.signal.aborted) {
        setError(failure instanceof StudyRequestError ? failure.message : "Unable to complete the study request. Please try again.");
      }
      return false;
    } finally {
      preview.abort();
      if (activeRequest.current === request) {
        activeRequest.current = null;
        setPendingTurn(null);
      }
    }
  }

  async function submitPrompt(input: SubmitPromptInput) {
    const entryText = input.entryInput.trim();
    if (!entryText) {
      return false;
    }

    const extraction = extractScriptureReferencesFromText(entryText);
    const selectedPassages = extraction.references;
    const hasPromptText = hasMeaningfulPromptText(extraction.residualText);
    if (selectedPassages.length === 0 && !hasPromptText) {
      return false;
    }

    const kind: "prompt" | "verse" =
      selectedPassages.length > 0 && !hasPromptText ? "verse" : "prompt";
    const selectedText = selectedPassages.join("; ");
    const verseLabel = `Selected verse${selectedPassages.length > 1 ? "s" : ""}: ${selectedText}`;
    const userText =
      kind === "verse"
        ? verseLabel
        : selectedPassages.length > 0
          ? `${verseLabel}\nQuestion: ${entryText}`
          : entryText;

    return executeStudyRequest({
      translation: input.translation,
      passages: selectedPassages,
      prompt: hasPromptText ? entryText : undefined,
      kind,
      userText
    });
  }

  async function selectRecommendation(input: {
    reference: string;
    translation: BibleTranslationId;
    prompt?: string;
  }) {
    const trimmedPrompt = input.prompt?.trim() ?? "";
    const userText = trimmedPrompt
      ? `Selected verse: ${input.reference}\nQuestion: ${trimmedPrompt}`
      : `Selected verse: ${input.reference}`;
    const kind: "prompt" | "verse" = trimmedPrompt ? "prompt" : "verse";

    return executeStudyRequest({
      translation: input.translation,
      passages: [input.reference],
      prompt: trimmedPrompt || undefined,
      kind,
      userText
    });
  }

  return {
    turns,
    pendingTurn,
    error,
    isLoading,
    resetStudy,
    submitPrompt,
    selectRecommendation,
    cancelPendingStudy
  };
}
