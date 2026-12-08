"use client";

import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";

import { LexiconPeek, useLexiconPeek } from "@/components/lexicon-peek";
import { useQuickJump } from "@/components/quick-jump-palette";
import { ScriptureAttribution } from "@/components/scripture-attribution";
import { TranslationPicker } from "@/components/translation-picker";
import {
  BibleSourceInfo,
  BibleTranslationId,
  bibleTranslationIdSchema,
  getTranslationLabel,
  DEFAULT_BIBLE_TRANSLATION
} from "@/lib/bible";
import { BIBLE_BOOKS, getBibleBook } from "@/lib/bible-books";
import { isEditableTarget } from "@/lib/keyboard-navigation";
import { parseJsonSafe } from "@/lib/study-client-utils";
import { buildPassagePath, parseScriptureReference } from "@/lib/scripture";
import type { WordLensAlignmentSummary, WordLensGlossSource } from "@/lib/word-lens-alignment";

type WordLensRow = {
  position: number;
  original: string;
  aiTranslation: string;
  glossSource: WordLensGlossSource;
  transliteration: string;
  note: string;
  lemma: string | null;
  strong: string | null;
  strongNormalized: string | null;
  strongsDef: string;
  kjvDef: string;
  morph: string | null;
  partOfSpeech: string;
  type: string;
  gender: string;
  number: string;
  state: string;
  long: string;
};

type WordLensMode = "lexical" | "ai";

type WordLensResponse = {
  mode?: WordLensMode;
  cached?: boolean;
  reference: string;
  chapterReference: string;
  translation: string;
  translationName: string;
  targetSource: BibleSourceInfo;
  selectedVerse: {
    verse: number;
    text: string;
  };
  sourceTranslation: string;
  sourceTranslationName: string;
  originalSource: BibleSourceInfo;
  sourceText: string;
  rows: WordLensRow[];
  alignmentSummary: WordLensAlignmentSummary;
  notice: string | null;
  previousReference: string | null;
  nextReference: string | null;
};

const DEFAULT_WORD_LENS_REFERENCE = "Genesis 1:1";

type VerseJumpLocation = { slug: string; chapter: number; verse: string };

function verseJumpLocation(reference: string): VerseJumpLocation {
  const parsed = parseScriptureReference(reference);
  const book = parsed && getBibleBook(parsed.book);
  return { slug: book ? book.slug : BIBLE_BOOKS[0].slug, chapter: parsed?.chapter ?? 1, verse: String(parsed?.verseStart ?? 1) };
}

function VerseJump({ location, disabled, onChange, onJump }: {
  location: VerseJumpLocation;
  disabled: boolean;
  onChange: (location: VerseJumpLocation) => void;
  onJump: (reference: string) => void;
}) {
  const { slug, chapter, verse } = location;
  const book = BIBLE_BOOKS.find((candidate) => candidate.slug === slug) ?? BIBLE_BOOKS[0];
  const chapterCount = Math.max(book.chapters, chapter);
  const id = useId();

  return <form className="wordLensJump" aria-label="Jump to a verse" onSubmit={(event) => {
    event.preventDefault();
    const verseNumber = Number(verse);
    if (Number.isSafeInteger(verseNumber) && verseNumber > 0) {
      onJump(`${book.name} ${chapter}:${verseNumber}`);
    }
  }}>
    <div className="wordLensJumpField">
      <label htmlFor={`${id}-book`}>Book</label>
      <select id={`${id}-book`} value={slug} disabled={disabled} onChange={(event) => onChange({ slug: event.target.value, chapter: 1, verse: "1" })}>
        {BIBLE_BOOKS.map((candidate) => <option key={candidate.slug} value={candidate.slug}>{candidate.name}</option>)}
      </select>
    </div>
    <div className="wordLensJumpField">
      <label htmlFor={`${id}-chapter`}>Chapter</label>
      <select id={`${id}-chapter`} value={chapter} disabled={disabled} onChange={(event) => onChange({ slug, chapter: Number(event.target.value), verse: "1" })}>
        {Array.from({ length: chapterCount }, (_, index) => index + 1).map((number) =>
          <option key={number} value={number}>{number}</option>
        )}
      </select>
    </div>
    <div className="wordLensJumpField">
      <label htmlFor={`${id}-verse`}>Verse</label>
      <input id={`${id}-verse`} type="number" inputMode="numeric" min={1} required value={verse} disabled={disabled}
        onChange={(event) => onChange({ slug, chapter, verse: event.target.value })} />
    </div>
    <button type="submit" disabled={disabled}>Go</button>
  </form>;
}

function syncWordLensUrl(reference: string, translation: string, mode: WordLensMode) {
  const url = new URL(window.location.href);
  url.searchParams.set("ref", reference);
  url.searchParams.set("translation", translation);
  url.searchParams.set("mode", mode);
  window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
}

function glossSourceLabel(source: WordLensGlossSource) {
  return source === "ai_aligned" ? "AI-aligned" : source === "lexicon_fallback" ? "Strong’s lexicon" : "Unmapped";
}

function buildWordAnalyticsHref(
  row: WordLensRow,
  sourceTranslation: string
): string | null {
  if (row.strongNormalized) {
    return `/word-analytics?strong=${encodeURIComponent(row.strongNormalized)}`;
  }
  if (row.lemma) {
    return `/word-analytics?lemma=${encodeURIComponent(row.lemma)}&sourceTranslation=${encodeURIComponent(
      sourceTranslation
    )}`;
  }
  return null;
}

function toTitleCase(input: string) {
  return input
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(" ");
}

function normalizeToken(input: string) {
  return input.trim().toLowerCase().replace(/[_\s-]+/g, "");
}

function formatMorphField(
  field: "partOfSpeech" | "type" | "gender" | "number" | "state",
  value: string
) {
  const raw = value.trim();
  if (!raw) {
    return "-";
  }

  const token = normalizeToken(raw);
  const dictionaries: Record<string, Record<string, string>> = {
    partOfSpeech: {
      n: "Noun",
      noun: "Noun",
      v: "Verb",
      verb: "Verb",
      adj: "Adjective",
      adjective: "Adjective",
      adv: "Adverb",
      adverb: "Adverb",
      prep: "Preposition",
      preposition: "Preposition",
      pron: "Pronoun",
      pronoun: "Pronoun",
      conj: "Conjunction",
      conjunction: "Conjunction",
      art: "Article",
      article: "Article",
      interj: "Interjection",
      interjection: "Interjection",
      part: "Particle",
      particle: "Particle"
    },
    type: {
      proper: "Proper",
      common: "Common",
      personal: "Personal",
      demonstrative: "Demonstrative",
      relative: "Relative",
      interrogative: "Interrogative",
      infinitive: "Infinitive",
      participle: "Participle",
      imperative: "Imperative"
    },
    gender: {
      m: "Masculine",
      masc: "Masculine",
      masculine: "Masculine",
      f: "Feminine",
      fem: "Feminine",
      feminine: "Feminine",
      n: "Neuter",
      neut: "Neuter",
      neuter: "Neuter",
      c: "Common",
      common: "Common"
    },
    number: {
      s: "Singular",
      sg: "Singular",
      singular: "Singular",
      p: "Plural",
      pl: "Plural",
      plural: "Plural",
      d: "Dual",
      dual: "Dual"
    },
    state: {
      abs: "Absolute",
      absolute: "Absolute",
      construct: "Construct",
      cstr: "Construct",
      emphatic: "Emphatic",
      emph: "Emphatic",
      determined: "Determined",
      indeterminate: "Indeterminate"
    }
  };

  const mapped = dictionaries[field][token];
  if (mapped) {
    return mapped;
  }

  return toTitleCase(raw.replace(/[_-]+/g, " "));
}

export default function WordLensPage() {
  const [referenceInput, setReferenceInput] = useState("");
  const [jumpLocation, setJumpLocation] = useState(() => verseJumpLocation(DEFAULT_WORD_LENS_REFERENCE));
  const [translation, setTranslation] = useState<BibleTranslationId>(
    DEFAULT_BIBLE_TRANSLATION
  );
  const [mode, setMode] = useState<WordLensMode>("ai");
  const [data, setData] = useState<WordLensResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingReference, setLoadingReference] = useState<string | null>(null);
  const isLoading = loadingReference !== null;
  const [expandedRows, setExpandedRows] = useState<Record<number, boolean>>({});
  const [hoveredWordPosition, setHoveredWordPosition] = useState<number | null>(
    null
  );
  const autoLoadedRef = useRef(false);
  const lensRequest = useRef<AbortController | null>(null);
  const [selectedWordPosition, setSelectedWordPosition] = useState<number | null>(null);
  const activeWordPosition = hoveredWordPosition ?? selectedWordPosition;
  const { isOpen: quickJumpOpen } = useQuickJump();
  const { peek, panelId, close: closePeek, reset: resetPeek, triggerProps } = useLexiconPeek();

  const canSubmit = useMemo(
    () => referenceInput.trim().length > 0 && !isLoading,
    [referenceInput, isLoading]
  );

  const fetchLens = useCallback(async (
    reference: string,
    nextTranslation: BibleTranslationId,
    nextMode: WordLensMode = "ai"
  ) => {
    lensRequest.current?.abort();
    resetPeek();
    const controller = new AbortController();
    lensRequest.current = controller;
    setLoadingReference(reference);
    setMode(nextMode);
    setReferenceInput(reference);
    setTranslation(nextTranslation);
    setError(null);

    try {
      const response = await fetch("/api/word-lens", {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          "x-source-route": "/word-lens"
        },
        body: JSON.stringify({
          reference,
          translation: nextTranslation,
          mode: nextMode
        })
      });

      const payload = (await parseJsonSafe(response)) as
        | WordLensResponse
        | { error: string };
      if (controller.signal.aborted) return;

      if (!response.ok || "error" in payload) {
        setData(null);
        const nextError =
          "error" in payload ? payload.error : "Unable to load word lens.";
        setError(nextError);
        return;
      }

      setData(payload);
      syncWordLensUrl(payload.reference, payload.translation, nextMode);
      setReferenceInput(payload.reference);
      setJumpLocation(verseJumpLocation(payload.reference));
      setTranslation(payload.translation as BibleTranslationId);
      setExpandedRows({});
      setHoveredWordPosition(null);
      setSelectedWordPosition(null);
    } catch {
      if (controller.signal.aborted) return;
      setData(null);
      setError("Unable to load word lens.");
    } finally {
      if (!controller.signal.aborted) { lensRequest.current = null; setLoadingReference(null); }
    }
  }, [resetPeek]);

  useEffect(() => {
    function loadFromUrl() {
      const params = new URLSearchParams(window.location.search);
      const requestedReference = params.get("ref");
      const parsed = requestedReference ? parseScriptureReference(requestedReference) : null;
      const requestedTranslation = bibleTranslationIdSchema.safeParse(params.get("translation"));
      const reference = parsed
        ? `${parsed.book} ${parsed.chapter}:${parsed.verseStart ?? 1}`
        : DEFAULT_WORD_LENS_REFERENCE;
      void fetchLens(reference, requestedTranslation.success ? requestedTranslation.data : DEFAULT_BIBLE_TRANSLATION, params.get("mode") === "lexical" ? "lexical" : "ai");
    }
    if (!autoLoadedRef.current) {
      autoLoadedRef.current = true;
      loadFromUrl();
    }
    window.addEventListener("popstate", loadFromUrl);
    return () => window.removeEventListener("popstate", loadFromUrl);
  }, [fetchLens]);

  const stepVerse = useCallback((direction: "previous" | "next") => {
    const reference = direction === "previous" ? data?.previousReference : data?.nextReference;
    if (!reference || lensRequest.current) return false;
    void fetchLens(reference, translation, mode);
    return true;
  }, [data?.previousReference, data?.nextReference, fetchLens, translation, mode]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "[" && event.key !== "]") return;
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey ||
        quickJumpOpen || isEditableTarget(event.target) || document.querySelector(".displayMenuPopover")) return;
      if (stepVerse(event.key === "[" ? "previous" : "next")) event.preventDefault();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [quickJumpOpen, stepVerse]);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reference = referenceInput.trim();
    if (!reference) {
      return;
    }
    await fetchLens(reference, translation, mode);
  }

  async function onTranslationChange(nextTranslation: BibleTranslationId) {
    if (isLoading) {
      return;
    }
    setTranslation(nextTranslation);
    if (mode === "lexical" || data?.mode === "lexical") {
      await fetchLens(data?.reference ?? referenceInput.trim(), nextTranslation, "lexical");
      return;
    }
    if (!data) {
      const targetReference = referenceInput.trim();
      if (targetReference) {
        await fetchLens(targetReference, nextTranslation, mode);
      }
      return;
    }

    const controller = new AbortController();
    lensRequest.current = controller;
    setLoadingReference(data.reference);
    setError(null);
    try {
      const response = await fetch("/api/word-lens/map", {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          "x-source-route": "/word-lens"
        },
        body: JSON.stringify({
          reference: data.reference,
          translation: nextTranslation
        })
      });

      const payload = (await parseJsonSafe(response)) as
        | {
            reference: string;
            translation: string;
            translationName: string;
            targetSource: BibleSourceInfo;
            selectedVerse: { verse: number; text: string };
            rows: Array<{ position: number; aiTranslation: string; glossSource: WordLensGlossSource }>;
            alignmentSummary: WordLensAlignmentSummary;
            error?: undefined;
          }
        | { error: string };
      if (controller.signal.aborted) return;

      if (!response.ok || "error" in payload) {
        const nextError =
          ("error" in payload ? payload.error : null) ||
          "Unable to update translation.";
        setError(nextError);
        return;
      }

      const mapByPosition = new Map(
        payload.rows.map((row) => [row.position, row])
      );
      setData((current) =>
        current
          ? {
              ...current,
              mode: "ai",
              cached: false,
              translation: payload.translation,
              translationName: payload.translationName,
              targetSource: payload.targetSource,
              alignmentSummary: payload.alignmentSummary,
              selectedVerse: {
                ...current.selectedVerse,
                text: payload.selectedVerse.text
              },
              rows: current.rows.map((row) => ({
                ...row,
                aiTranslation:
                  mapByPosition.get(row.position)?.aiTranslation ?? "",
                glossSource: mapByPosition.get(row.position)?.glossSource ?? "unmapped",
                // Existing notes refer to the previous target edition.
                note: ""
              }))
            }
          : current
      );
      setTranslation(payload.translation as BibleTranslationId);
      syncWordLensUrl(payload.reference, payload.translation, "ai");
    } catch {
      if (controller.signal.aborted) return;
      setError("Unable to update translation.");
    } finally {
      if (!controller.signal.aborted) { lensRequest.current = null; setLoadingReference(null); }
    }
  }

  function selectWord(position: number, fromTile: boolean) {
    setSelectedWordPosition(position);
    setHoveredWordPosition(position);
    setExpandedRows((current) => ({ ...current, [position]: fromTile || !current[position] }));
    if (fromTile) {
      const button = document.getElementById(`word-lens-row-button-${position}`);
      button?.focus({ preventScroll: true });
      button?.scrollIntoView({ block: "nearest", inline: "nearest" });
    } else {
      document.getElementById(`word-lens-tile-${position}`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }

  return (
    <section className="grid">
      <article className="card">
        <div className="studyTopHeader">
          <h1>Interlinear</h1>
        </div>
        <div className="wordLensTopRow">
          <p className="muted">
            Analyze one verse at a time in the original language with lexical
            and morphology support.
          </p>
          <form className="wordLensSearchForm" onSubmit={onSubmit}>
            <input
              aria-label="Verse reference"
              value={loadingReference ?? referenceInput}
              readOnly={isLoading}
              onChange={(event) => setReferenceInput(event.target.value)}
              placeholder="Genesis 1:1"
            />
            <button type="submit" disabled={!canSubmit}>
              {isLoading ? "Loading..." : "Analyze"}
            </button>
          </form>
        </div>
        {loadingReference ? <p className="muted" role="status">Loading interlinear for “{loadingReference}”…</p> : null}
        <div className="wordLensJumpRow">
          <VerseJump location={jumpLocation} disabled={isLoading} onChange={setJumpLocation}
            onJump={(reference) => void fetchLens(reference, translation, mode)} />
          <small className="muted">[ / ] step verses</small>
        </div>
        <div className="wordLensModeBar" aria-label="Interlinear mode">
          <button type="button" className="secondary" disabled={isLoading && mode === "lexical"} aria-pressed={mode === "lexical"}
            onClick={() => void fetchLens(referenceInput.trim() || DEFAULT_WORD_LENS_REFERENCE, translation, "lexical")}>
            Instant Lexical (No AI)
          </button>
          <span className="muted">Local Strong’s glosses and morphology · no AI allowance used.</span>
        </div>
        {error ? <div className="wordLensError" role="alert">
          <p>{error}</p>
          {mode === "ai" ? <button type="button" className="secondary" disabled={isLoading}
            onClick={() => void fetchLens(referenceInput.trim() || DEFAULT_WORD_LENS_REFERENCE, translation, "lexical")}>
            View Instant Lexical Interlinear (No AI)
          </button> : null}
        </div> : null}
      </article>

      {data ? (
        <article className="card wordLensCard">
          <div className="wordLensHeader">
            <h2>{data.reference}</h2>
            <div className="wordLensNav">
              <button
                type="button"
                className="linkButton"
                aria-keyshortcuts="["
                disabled={!data.previousReference || isLoading}
                onClick={() => stepVerse("previous")}
              >
                {"<- Prev"}
              </button>
              <button
                type="button"
                className="linkButton"
                aria-keyshortcuts="]"
                disabled={!data.nextReference || isLoading}
                onClick={() => stepVerse("next")}
              >
                {"Next ->"}
              </button>
            </div>
          </div>
          <nav className="scriptureActions" aria-label="Study this passage">
            <a href={buildPassagePath(data.reference, data.translation) ?? "/search"}>Read chapter</a>
            <a href={`/compare?${new URLSearchParams({ ref: data.reference, translations: Array.from(new Set([data.translation, "kjv", "web"])).join(",") })}`}>Compare translations</a>
            <a href={`/study?${new URLSearchParams({ ref: data.reference, translation: data.translation })}`}>Study passage</a>
            <a href="/word-analytics">Lexicon &amp; Concordance</a>
          </nav>
          {data.mode === "lexical" ? <div className="wordLensModeBar">
            <button type="button" disabled={isLoading} onClick={() => void fetchLens(data.reference, translation, "ai")}>AI-Align to {data.translationName || getTranslationLabel(translation)}</button>
            <small className="muted">Dynamic multilingual alignment uses your interlinear AI allowance.</small>
          </div> : data.cached ? <span className="interlinearModeBadge">AI-aligned (cached)</span> : null}
          {data.notice ? <p className="muted">{data.notice}</p> : null}

          <section className="wordLensVerseBlock">
            <p
              className="wordLensOriginalText paragraphText scriptureText"
              dir={data.originalSource.direction}
              lang={data.originalSource.languageIso}
            >
              {data.rows.length > 0
                ? data.rows.map((row, index) => (
                    <span
                      key={row.position}
                      className={`wordLensOriginalToken${
                        activeWordPosition === row.position ? " hovered" : ""
                      }`}
                      onMouseEnter={() => setHoveredWordPosition(row.position)}
                      onMouseLeave={() => setHoveredWordPosition(null)}
                    >
                      {row.original}
                      {index < data.rows.length - 1 ? " " : ""}
                    </span>
                  ))
                : data.sourceText}
            </p>
            <p
              className="muted wordLensSourceLabel"
              dir={data.originalSource.direction}
              lang={data.originalSource.languageIso}
            >
              {data.sourceTranslationName} (original)
            </p>
            <p
              key={`${data.reference}-${data.translation}`}
              className="wordLensTranslationText scriptureText"
              dir={data.targetSource.direction}
              lang={data.targetSource.languageIso}
            >
              {data.selectedVerse.text}
            </p>
            <div className="muted wordLensTranslationLabel">
              <TranslationPicker
                id="word-lens-translation"
                className="wordLensVersionField"
                label="Version"
                value={(data?.translation as BibleTranslationId) ?? translation}
                onChange={(value) => void onTranslationChange(value)}
                disabled={isLoading}
              />
            </div>
            <ScriptureAttribution source={data.targetSource} />
          </section>

          <aside className="wordLensTransparency" aria-label="Alignment sources">
            <p>
              {data.alignmentSummary.totalTokens} words · {data.alignmentSummary.aiAlignedCount} AI-aligned to {data.translationName}
              {` · ${data.alignmentSummary.lexiconFallbackCount} Strong’s lexicon`}
              {data.alignmentSummary.unmappedCount > 0 ? ` · ${data.alignmentSummary.unmappedCount} unmapped` : ""}
            </p>
            <p className="muted">
              AI alignments and nuance notes are assistive suggestions and may be mistaken.
              Strong’s glosses and morphology come from lexical data; fallback glosses may be in English.
              Read the Scripture above in context; AI is no substitute for Scripture, prayer, or pastoral guidance.
            </p>
          </aside>

          <section aria-label="Interlinear word tiles">
            <ol className="wordLensTileStrip" dir={data.sourceTranslation === "uhb" ? "rtl" : "ltr"}>
              {data.rows.map((row) => (
                <li
                  key={row.position}
                  className={`wordLensTile${activeWordPosition === row.position ? " active" : ""}`}
                  onMouseEnter={() => setHoveredWordPosition(row.position)}
                  onMouseLeave={() => setHoveredWordPosition(null)}
                  onFocus={() => setHoveredWordPosition(row.position)}
                  onBlur={() => setHoveredWordPosition(null)}
                >
                  <div
                    id={`word-lens-tile-${row.position}`}
                    className={`wordLensTileBody${activeWordPosition === row.position ? " active" : ""}`}
                  >
                    <button
                      type="button"
                      className="wordLensTileButton"
                      onClick={() => selectWord(row.position, true)}
                      aria-controls={`word-lens-details-${row.position}`}
                      aria-expanded={Boolean(expandedRows[row.position])}
                      aria-label={`Word ${row.position}: ${row.original}. Show lexical details`}
                    >
                      <span className="wordLensTileOriginal scriptureText" lang={data.originalSource.languageIso}>{row.original}</span>
                      <span className="muted" dir="ltr">{row.transliteration || "—"}</span>
                      <span
                        className={`wordLensTileGloss ${row.glossSource}`}
                        dir={row.glossSource === "lexicon_fallback" ? "ltr" : data.targetSource.direction}
                        lang={row.glossSource === "lexicon_fallback" ? "en" : data.targetSource.languageIso}
                      >{row.aiTranslation || "—"}</span>
                      <span className="wordLensGlossSource" dir="ltr">{glossSourceLabel(row.glossSource)}</span>
                    </button>
                    {row.strongNormalized ? (
                      <a href={`/word-analytics?strong=${encodeURIComponent(row.strongNormalized)}`} dir="ltr">{row.strongNormalized}</a>
                    ) : <span className="muted" dir="ltr">No Strong’s number</span>}
                  </div>
                  {row.strongNormalized ? <button type="button" className="secondary lexiconPeekTrigger" dir="ltr"
                    {...triggerProps(row.strongNormalized, `word-lens-tile-peek-${row.position}`)}>Peek</button> : null}
                  <span className="wordLensMorphPill" dir="ltr" title={row.morph ?? undefined}>
                    {[row.partOfSpeech && formatMorphField("partOfSpeech", row.partOfSpeech), row.long].filter(Boolean).join(" · ") || "Morphology unavailable"}
                  </span>
                </li>
              ))}
            </ol>
          </section>
          {peek ? <LexiconPeek key={peek.trigger.id} id={panelId} strong={peek.strong} onClose={closePeek} /> : null}

          <div className="wordLensTableWrap">
            <table className="wordLensTable">
              <caption className="muted">Word details · select a word to explore its lexical data</caption>
              <thead>
                <tr>
                  <th>Aligned gloss / source</th>
                  <th>Original</th>
                  <th>Transliteration</th>
                  <th className="wordLensNoteCol">AI note</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((row) => {
                  const expanded = Boolean(expandedRows[row.position]);
                  const analyticsHref = buildWordAnalyticsHref(
                    row,
                    data.sourceTranslation
                  );
                  return (
                    <Fragment key={row.position}>
                      <tr
                        className={`wordLensRow${activeWordPosition === row.position ? " active" : ""}`}
                        onMouseEnter={() => setHoveredWordPosition(row.position)}
                        onMouseLeave={() => setHoveredWordPosition(null)}
                        onFocus={() => setHoveredWordPosition(row.position)}
                        onBlur={() => setHoveredWordPosition(null)}
                        onClick={() => selectWord(row.position, false)}
                      >
                        <td
                          dir={row.glossSource === "lexicon_fallback" ? "ltr" : data.targetSource.direction}
                          lang={row.glossSource === "lexicon_fallback" ? "en" : data.targetSource.languageIso}
                        >
                          {row.aiTranslation || "-"}
                          <span className="wordLensGlossSource" dir="ltr">{glossSourceLabel(row.glossSource)}</span>
                        </td>
                        <td
                          dir={data.originalSource.direction}
                          lang={data.originalSource.languageIso}
                        >
                          <button
                            type="button"
                            id={`word-lens-row-button-${row.position}`}
                            className="linkButton"
                            aria-expanded={expanded}
                            aria-controls={`word-lens-details-${row.position}`}
                          >{row.original}</button>
                        </td>
                        <td>{row.transliteration || "-"}</td>
                        <td className="wordLensNoteCol">{row.note || ""}</td>
                      </tr>
                        <tr id={`word-lens-details-${row.position}`} className="wordLensDetails" hidden={!expanded}>
                          <td colSpan={4}>
                            <div className="wordLensDetailsGrid">
                              <div className="wordLensDetailsCol">
                                <p>
                                  <strong>Lemma:</strong>{" "}
                                  {row.lemma ? (
                                    <a
                                      href={`/word-analytics?lemma=${encodeURIComponent(row.lemma)}&sourceTranslation=${encodeURIComponent(
                                        data.sourceTranslation
                                      )}`}
                                    >
                                      {row.lemma}
                                    </a>
                                  ) : (
                                    "-"
                                  )}
                                </p>
                                <p>
                                  <strong>Strong:</strong> {row.strong || "-"}
                                </p>
                                <p>
                                  <strong>Strong (normalized):</strong>{" "}
                                  {row.strongNormalized ? (
                                    <span className="strongLinkActions">
                                      <a href={`/word-analytics?strong=${encodeURIComponent(row.strongNormalized)}`}>
                                        {row.strongNormalized}
                                      </a>
                                      <button type="button" className="secondary lexiconPeekTrigger"
                                        {...triggerProps(row.strongNormalized, `word-lens-detail-peek-${row.position}`)}>Peek</button>
                                    </span>
                                  ) : (
                                    "-"
                                  )}
                                </p>
                                <p>
                                  <strong>Morph:</strong> {row.morph || "-"}
                                </p>
                                <p>
                                  <strong>Part of speech:</strong>{" "}
                                  {formatMorphField("partOfSpeech", row.partOfSpeech)}
                                </p>
                                <p>
                                  <strong>Type:</strong> {formatMorphField("type", row.type)}
                                </p>
                                <p>
                                  <strong>Gender:</strong> {formatMorphField("gender", row.gender)}
                                </p>
                                <p>
                                  <strong>Number:</strong> {formatMorphField("number", row.number)}
                                </p>
                                <p>
                                  <strong>State:</strong> {formatMorphField("state", row.state)}
                                </p>
                                <p>
                                  <strong>Long:</strong> {row.long || "-"}
                                </p>
                              </div>
                              <div className="wordLensDetailsCol wordLensDetailsColWide">
                                <p>
                                  <strong>Strong definition:</strong>{" "}
                                  {row.strongsDef || "-"}
                                </p>
                                <p>
                                  <strong>KJV glossary:</strong> {row.kjvDef || "-"}
                                </p>
                                <p className="wordLensNoteDetail">
                                  <strong>AI note:</strong> {row.note || "-"}
                                </p>
                                {analyticsHref ? (
                                  <div className="wordLensDetailsActionRow">
                                    <a
                                      href={analyticsHref}
                                      onClick={(event) => event.stopPropagation()}
                                    >
                                      View word analytics
                                    </a>
                                  </div>
                                ) : null}
                              </div>
                            </div>
                          </td>
                        </tr>
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </article>
      ) : null}
    </section>
  );
}
