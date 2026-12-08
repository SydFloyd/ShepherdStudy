import { useCallback, useEffect, useRef, useState } from "react";

import { createSseEventParser } from "@/lib/ai-json-stream";
import { BibleTranslationId, isEsvTranslation } from "@/lib/bible";
import {
  PassagePreviewPayload,
  PendingStudyTurn,
  StudyThreadDetail,
  StudyThreadSummary,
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
  const [threads, setThreads] = useState<StudyThreadSummary[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [pendingTurn, setPendingTurn] = useState<PendingStudyTurn | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isHistoryLoading, setIsHistoryLoading] = useState(false);
  const activeRequest = useRef<AbortController | null>(null);
  const turnSequence = useRef(0);
  const isLoading = pendingTurn !== null;

  function cancelPendingStudy() {
    activeRequest.current?.abort();
  }

  const discardPendingStudy = useCallback(() => {
    const request = activeRequest.current;
    activeRequest.current = null;
    request?.abort();
    setPendingTurn(null);
  }, []);

  useEffect(() => () => {
    const request = activeRequest.current;
    activeRequest.current = null;
    request?.abort();
  }, []);

  function upsertThread(summary: StudyThreadSummary) {
    setThreads((current) => {
      const next = [summary, ...current.filter((item) => item.id !== summary.id)];
      next.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
      return next;
    });
  }

  const loadThreads = useCallback(async () => {
    setIsHistoryLoading(true);
    const response = await fetch("/api/study/threads");
    const data = (await parseJsonSafe(response)) as
      | { threads: StudyThreadSummary[] }
      | { error: string };

    if (!response.ok || "error" in data) {
      setThreads([]);
      setIsHistoryLoading(false);
      return;
    }

    setThreads(data.threads);
    setIsHistoryLoading(false);
  }, []);

  useEffect(() => {
    void loadThreads();
  }, [loadThreads]);

  async function loadThread(threadId: string) {
    discardPendingStudy();
    setIsHistoryLoading(true);
    const response = await fetch(`/api/study/threads/${threadId}`);
    const data = (await parseJsonSafe(response)) as
      | StudyThreadDetail
      | { error: string };

    if (!response.ok || "error" in data) {
      const message =
        "error" in data ? data.error : "Unable to load study thread.";
      setError(message);
      setIsHistoryLoading(false);
      return null;
    }

    setTurns(data.turns);
    setActiveThreadId(data.thread.id);
    upsertThread(data.thread);
    setError(null);
    setIsHistoryLoading(false);
    return data;
  }

  async function archiveThread(threadId: string) {
    const response = await fetch(`/api/study/threads/${threadId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archive: true })
    });

    if (!response.ok) {
      const data = (await parseJsonSafe(response)) as { error?: string };
      setError(data.error ?? "Unable to archive study thread.");
      return false;
    }

    setThreads((current) => current.filter((item) => item.id !== threadId));

    if (activeThreadId === threadId) {
      discardPendingStudy();
      setActiveThreadId(null);
      setTurns([]);
    }
    return true;
  }

  async function renameThread(threadId: string, title: string) {
    const normalizedTitle = title.trim();
    if (!normalizedTitle) {
      return false;
    }

    const response = await fetch(`/api/study/threads/${threadId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: normalizedTitle })
    });

    const data = (await parseJsonSafe(response)) as
      | { thread: StudyThreadSummary }
      | { error?: string };

    if (!response.ok || !("thread" in data)) {
      setError(("error" in data && data.error) || "Unable to rename study thread.");
      return false;
    }

    upsertThread(data.thread);
    if (activeThreadId === data.thread.id) {
      setActiveThreadId(data.thread.id);
    }
    return true;
  }

  const startNewThread = useCallback(() => {
    discardPendingStudy();
    setActiveThreadId(null);
    setTurns([]);
    setError(null);
  }, [discardPendingStudy]);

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
          threadId: activeThreadId ?? undefined,
          kind: input.kind,
          userText: input.userText,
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

      if (studyData.thread) {
        upsertThread({
          id: studyData.thread.id,
          title: studyData.thread.title ?? "Untitled Study",
          translation: input.translation,
          archivedAt: studyData.thread.archivedAt,
          updatedAt: studyData.thread.updatedAt
        });
        setActiveThreadId(studyData.thread.id);
      }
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
    threads,
    activeThreadId,
    pendingTurn,
    error,
    isLoading,
    isHistoryLoading,
    setError,
    loadThreads,
    loadThread,
    archiveThread,
    renameThread,
    startNewThread,
    submitPrompt,
    selectRecommendation,
    cancelPendingStudy
  };
}
