"use client";

import Link from "next/link";
import type { Route } from "next";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";

import { ScriptureAttribution } from "@/components/scripture-attribution";
import { TranslationPicker } from "@/components/translation-picker";
import {
  BibleSourceInfo,
  bibleTranslationIdSchema,
  DEFAULT_BIBLE_TRANSLATION,
  getTranslationLabel,
  isOldTestamentBook
} from "@/lib/bible";
import { formatComparisonForCopy } from "@/lib/compare-copy";
import { buildPassagePath, parseScriptureReference } from "@/lib/scripture";
import type { CompareResponse } from "@/lib/verse-compare-contract";
import { buildLinkedSideBySideDiff } from "@/lib/text-diff";
import type { LinkedDiffSegment } from "@/lib/text-diff";

const DEFAULT_REFERENCE = "John 1:1-5";

type ComputedVerseDiff = {
  verse: number;
  paragraph: number;
  segments: LinkedDiffSegment[];
};

function DiffText(input: {
  verse: number;
  segments: LinkedDiffSegment[];
  hoveredTokenKey: string | null;
  onHoverToken: (tokenKey: string | null) => void;
}) {
  function buildTokenKey(groupId: number) {
    return `${input.verse}:${groupId}`;
  }

  if (input.segments.length === 0) {
    const isTokenHoveredInVerse = input.hoveredTokenKey?.startsWith(
      `${input.verse}:`
    );
    return (
      <span
        className={`muted compareMissingVerse${
          isTokenHoveredInVerse ? " is-token-hovered" : ""
        }`}
      >
        -
      </span>
    );
  }

  return (
    <>
      {input.segments.map((segment, index) => (
        <span
          key={`${segment.type}-${segment.groupId}-${index}`}
          className={`diffToken ${segment.type}${
            input.hoveredTokenKey === buildTokenKey(segment.groupId)
              ? " tokenHover"
              : ""
          }`}
          onMouseEnter={() => input.onHoverToken(buildTokenKey(segment.groupId))}
          onMouseLeave={() => input.onHoverToken(null)}
        >
          {segment.text}
        </span>
      ))}
    </>
  );
}

function DiffVerseParagraphs(input: {
  verses: ComputedVerseDiff[];
  side: "left" | "right";
  hoveredVerse: number | null;
  onHoverVerse: (verse: number | null) => void;
  hoveredTokenKey: string | null;
  onHoverToken: (tokenKey: string | null) => void;
  source: BibleSourceInfo;
}) {
  const paragraphGroups = input.verses.reduce<
    Array<{
      paragraph: number;
      verses: typeof input.verses;
    }>
  >((groups, verse) => {
    const current = groups[groups.length - 1];
    if (!current || current.paragraph !== verse.paragraph) {
      groups.push({ paragraph: verse.paragraph, verses: [verse] });
    } else {
      current.verses.push(verse);
    }
    return groups;
  }, []);

  return (
    <div
      className="paragraphList compareParagraphList scriptureText"
      dir={input.source.direction}
      lang={input.source.languageIso}
      onMouseLeave={() => {
        input.onHoverVerse(null);
        input.onHoverToken(null);
      }}
    >
      {paragraphGroups.map((group) => (
        <p key={`${input.side}-p-${group.paragraph}`} className="paragraphText compareText">
          {group.verses.map((verseRow) => (
            <span
              key={`${input.side}-${verseRow.verse}`}
              className={`verseInline compareVerseInline${
                input.hoveredVerse === verseRow.verse ? " is-hovered" : ""
              }`}
              onMouseEnter={() => input.onHoverVerse(verseRow.verse)}
              onFocus={() => input.onHoverVerse(verseRow.verse)}
              onBlur={() => input.onHoverVerse(null)}
              tabIndex={0}
            >
              <span className="verseNumber">{verseRow.verse}</span>
              {" "}
              <DiffText
                verse={verseRow.verse}
                segments={verseRow.segments}
                hoveredTokenKey={input.hoveredTokenKey}
                onHoverToken={input.onHoverToken}
              />
              {" "}
            </span>
          ))}
        </p>
      ))}
    </div>
  );
}

function CompareContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedReference = searchParams.get("ref")?.trim() || DEFAULT_REFERENCE;
  const requestedTranslations = searchParams.get("translations") ?? `${DEFAULT_BIBLE_TRANSLATION},kjv`;
  const [referenceInput, setReferenceInput] = useState(requestedReference);
  const [translations, setTranslations] = useState<string[]>([DEFAULT_BIBLE_TRANSLATION, "kjv"]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<CompareResponse | null>(null);
  const [copyStatus, setCopyStatus] = useState<{ comparison: CompareResponse; message: string } | null>(null);
  const [hoveredVerse, setHoveredVerse] = useState<number | null>(null);
  const [hoveredTokenKey, setHoveredTokenKey] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const view = searchParams.get("view") === "parallel" || translations.length > 2 ? "parallel" : "diff";

  useEffect(() => {
    const reference = requestedReference;
    const requested = requestedTranslations.split(",");
    const parsed = requested.map((translation) => bibleTranslationIdSchema.safeParse(translation));
    const editions = Array.from(new Set(parsed.flatMap((item) => item.success ? [item.data] : [])));
    setReferenceInput(reference);
    setData(null);
    setCopyStatus(null);
    setError(null);
    setHoveredVerse(null);
    setHoveredTokenKey(null);
    if (parsed.some((item) => !item.success) || editions.length < 2 || editions.length > 6) {
      setError("Choose between two and six different Bible translations.");
      setIsLoading(false);
      return;
    }
    setTranslations(editions);
    const controller = new AbortController();
    setIsLoading(true);
    async function load() {
      try {
        const response = await fetch("/api/verse-compare", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-source-route": "/compare" },
          body: JSON.stringify({ reference, translations: editions }),
          signal: controller.signal
        });
        const payload = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok || "error" in payload) throw new Error(payload.error ?? "Unable to compare verses.");
        setData(payload as CompareResponse);
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Unable to compare verses.");
      } finally {
        if (!controller.signal.aborted) setIsLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [requestedReference, requestedTranslations, reloadKey]);

  function navigate(reference: string, editions = translations, nextView?: "diff" | "parallel", reload = false) {
    const unique = Array.from(new Set(editions));
    if (unique.length < 2) { setError("Choose at least two different translations."); return; }
    const params = new URLSearchParams({ ref: reference, translations: unique.join(",") });
    params.set("view", nextView ?? (unique.length > 2 ? "parallel" : view));
    if (reload && reference === requestedReference && unique.join(",") === requestedTranslations) {
      setReloadKey((current) => current + 1);
    }
    router.push(`/compare?${params}`, { scroll: false });
  }

  async function copyComparison(comparison: CompareResponse) {
    try {
      await navigator.clipboard.writeText(formatComparisonForCopy(comparison));
      setCopyStatus({ comparison, message: "Comparison copied with attributions." });
    } catch {
      setCopyStatus({ comparison, message: "Couldn’t access the clipboard. Check your browser’s clipboard permissions and try again." });
    }
  }

  const activeReference = data?.reference ?? searchParams.get("ref") ?? DEFAULT_REFERENCE;
  const parsedReference = parseScriptureReference(activeReference);
  const original = parsedReference && isOldTestamentBook(parsedReference.book) ? "uhb" : "ugnt";
  const verseNumbers = useMemo(() => Array.from(new Set(data?.columns.flatMap((column) => column.verses.map((verse) => verse.verse)) ?? [])).sort((a, b) => a - b), [data]);
  const computedDiffBySide = useMemo(() => {
    const result: { left: ComputedVerseDiff[]; right: ComputedVerseDiff[] } = { left: [], right: [] };
    if (view !== "diff") return result;
    const left = new Map(data?.left.verses.map((verse) => [verse.verse, verse]) ?? []);
    const right = new Map(data?.right.verses.map((verse) => [verse.verse, verse]) ?? []);
    for (const verse of verseNumbers) {
      const diff = buildLinkedSideBySideDiff({ leftText: left.get(verse)?.text ?? "", rightText: right.get(verse)?.text ?? "" });
      result.left.push({ verse, paragraph: left.get(verse)?.paragraph ?? right.get(verse)?.paragraph ?? 1, segments: diff.left });
      result.right.push({ verse, paragraph: right.get(verse)?.paragraph ?? left.get(verse)?.paragraph ?? 1, segments: diff.right });
    }
    return result;
  }, [data, verseNumbers, view]);

  return <section className="grid comparePage">
    <article className="card">
      <div className="compareTopHeader">
        <h1>Translation Comparison</h1>
        <form className="compareForm" onSubmit={(event) => {
          event.preventDefault();
          navigate(referenceInput.trim() || activeReference, translations, undefined, true);
        }}>
          <label className="srOnly" htmlFor="compare-reference">Scripture reference</label>
          <input id="compare-reference" value={isLoading ? requestedReference : referenceInput} readOnly={isLoading} onChange={(event) => setReferenceInput(event.target.value)} placeholder="John 1:1-5" maxLength={120} required />
          <button type="submit" disabled={isLoading}>{isLoading ? "Comparing…" : "Compare"}</button>
        </form>
      </div>
      <p className="muted">Read the passage across editions, with linked word differences or a verse-by-verse parallel view.</p>
      <div className="comparePresets" aria-label="Comparison presets">
        <button type="button" className="linkButton" disabled={isLoading} onClick={() => navigate(activeReference, [DEFAULT_BIBLE_TRANSLATION, "kjv"], "diff")}>NASB + KJV diff</button>
        <button type="button" className="linkButton" disabled={isLoading} onClick={() => navigate(activeReference, [DEFAULT_BIBLE_TRANSLATION, "esv", "kjv", "web"], "parallel")}>NASB · ESV · KJV · WEB</button>
        <button type="button" className="linkButton" disabled={isLoading} onClick={() => navigate(activeReference, [DEFAULT_BIBLE_TRANSLATION, "esv", "web", "kjv", "asv"], "parallel")}>NASB · ESV · WEB · KJV · ASV</button>
        <button type="button" className="linkButton" disabled={isLoading} onClick={() => navigate(activeReference, ["web", "kjv", "asv"], "parallel")}>Public domain (WEB · KJV · ASV)</button>
        <button type="button" className="linkButton" disabled={isLoading || translations.length >= 6 || translations.includes(original)} onClick={() => navigate(activeReference, [...translations, original], "parallel")}>+ Original Hebrew/Greek</button>
      </div>
      <div className="compareTranslationControls">
        {translations.map((translation, index) => <div className="compareTranslationControl" key={`${index}-${translation}`}>
          <TranslationPicker id={`compare-translation-${index}`} label={`Translation ${index + 1}`} value={translation} disabled={isLoading}
            onChange={(next) => {
              if (translations.includes(next)) { setError("That translation is already selected."); return; }
              navigate(activeReference, translations.map((current, position) => position === index ? next : current));
            }} />
          {translations.length > 2 ? <button type="button" className="linkButton compareRemove" disabled={isLoading}
            aria-label={`Remove ${getTranslationLabel(translation)}`} onClick={() => navigate(activeReference, translations.filter((_, position) => position !== index))}>Remove</button> : null}
        </div>)}
      </div>
      <div className="compareToolbar">
        <button type="button" className="linkButton" disabled={isLoading || translations.length >= 6} onClick={() => {
          const next = ["web", "kjv", "asv", "esv", original, DEFAULT_BIBLE_TRANSLATION].find((translation) => !translations.includes(translation));
          if (next) navigate(activeReference, [...translations, next], "parallel");
        }}>+ Add translation</button>
        <div className="compareViewToggle" role="group" aria-label="Comparison view">
          <button type="button" aria-pressed={view === "diff"} disabled={isLoading || translations.length !== 2}
            onClick={() => navigate(activeReference, translations, "diff")}>Diff</button>
          <button type="button" aria-pressed={view === "parallel"} disabled={isLoading}
            onClick={() => navigate(activeReference, translations, "parallel")}>Parallel by verse</button>
        </div>
      </div>
      {error ? <p role="alert">{error}</p> : null}
      <p className="muted" role="status" aria-live="polite">{isLoading ? `Comparing “${requestedReference}”…` : `${translations.length} translations selected`}</p>
    </article>

    {data ? <article className="card">
      <div className="compareNavHeaderRow">
        <div className="compareNavControl compareNavControlLeft">
          <button type="button" className="linkButton" disabled={!data.previousReference || isLoading} onClick={() => data.previousReference && navigate(data.previousReference)}>← Prev</button>
          <p className="muted compareNavRef">{data.previousReference}</p>
        </div>
        <h2 className="compareNavTitle">{data.reference}</h2>
        <div className="compareNavControl compareNavControlRight">
          <button type="button" className="linkButton" disabled={!data.nextReference || isLoading} onClick={() => data.nextReference && navigate(data.nextReference)}>Next →</button>
          <p className="muted compareNavRef">{data.nextReference}</p>
        </div>
      </div>
      <div className="compareCopyControls">
        <button type="button" disabled={!data.columns.some((column) => !column.unavailableReason && column.verses.length > 0)}
          onClick={() => void copyComparison(data)}>Copy comparison</button>
        <span className="muted" role="status">{copyStatus?.comparison === data ? copyStatus.message : ""}</span>
      </div>
      {view === "diff" ? <div className="compareGrid">
        {(["left", "right"] as const).map((side) => <section className="comparePanel" key={side}>
          <h3>{data[side].translationName}</h3>
          {data[side].unavailableReason ? <p className="muted">{data[side].unavailableReason}</p> : data[side].source ? <DiffVerseParagraphs
            verses={computedDiffBySide[side]} side={side} hoveredVerse={hoveredVerse} onHoverVerse={setHoveredVerse}
            hoveredTokenKey={hoveredTokenKey} onHoverToken={setHoveredTokenKey} source={data[side].source} /> : null}
          <ScriptureAttribution source={data[side].source} />
        </section>)}
      </div> : <div className="parallelVerses">
        {data.columns.filter((column) => column.unavailableReason).map((column) => <div className="parallelUnavailable" key={column.translation}>
          <strong>{column.translationName}</strong><p className="muted">{column.unavailableReason}</p>
        </div>)}
        {verseNumbers.map((verse) => {
          const reference = parsedReference ? `${parsedReference.book} ${parsedReference.chapter}:${verse}` : data.reference;
          const readable = data.columns.find((column) => !column.unavailableReason)?.translation ?? "web";
          return <section className="parallelVerse" key={verse}>
            <header className="parallelVerseHeader"><h3>{reference}</h3>
              <div className="scriptureActions">
                <Link href={`/word-lens?${new URLSearchParams({ ref: reference, translation: readable })}`}>Interlinear</Link>
                <Link href={(buildPassagePath(reference, readable) ?? "/search") as Route}>Read chapter</Link>
              </div>
            </header>
            {data.columns.filter((column) => !column.unavailableReason).map((column) => {
              const text = column.verses.find((item) => item.verse === verse)?.text;
              return <div className="parallelTranslationRow" key={column.translation}>
                <span className="parallelTranslationName">{column.translationName}</span>
                <p className="scriptureText" dir={column.source?.direction} lang={column.source?.languageIso}>{text ?? "This verse is not included in this edition."}</p>
              </div>;
            })}
          </section>;
        })}
        <div className="parallelAttributions">
          {data.columns.map((column) => <ScriptureAttribution key={column.translation} source={column.source} />)}
        </div>
      </div>}
    </article> : null}
  </section>;
}

export default function ComparePage() {
  return <Suspense fallback={<p className="card">Loading translation comparison…</p>}><CompareContent /></Suspense>;
}
