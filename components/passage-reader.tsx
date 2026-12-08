"use client";

import Link from "next/link";
import type { Route } from "next";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState } from "react";

import { PassageVersionSelect } from "@/components/passage-version-select";
import { ScriptureAttribution } from "@/components/scripture-attribution";
import { RelatedVersePreviews } from "@/components/semantic-verse-previews";
import { useQuickJump } from "@/components/quick-jump-palette";
import type { BibleSourceInfo } from "@/lib/bible";
import { BIBLE_BOOKS, getAdjacentChapter, getBibleBook } from "@/lib/bible-books";
import { isEditableTarget } from "@/lib/keyboard-navigation";
import { buildPassagePath, tokenizeScriptureReferences } from "@/lib/scripture";
import type { CompareResponse } from "@/lib/verse-compare-contract";
import type { WordLensGlossSource } from "@/lib/word-lens-alignment";

export type ReaderVerse = {
  verse: number;
  paragraph: number;
  text: string;
  notes: Array<{ kind: "footnote" | "crossref"; caller: string | null; text: string }>;
};

type ChapterData = {
  reference: string;
  translationName: string;
  source: BibleSourceInfo;
  verses: ReaderVerse[];
};

type OriginalWords = {
  originalSource: BibleSourceInfo;
  notice: string | null;
  rows: Array<{
    position: number;
    original: string;
    transliteration: string;
    aiTranslation: string;
    glossSource: WordLensGlossSource;
    strongNormalized: string | null;
  }>;
};

type Tab = "notes" | "parallel" | "interlinear" | "related";
const TABS: Array<{ id: Tab; label: string }> = [
  { id: "notes", label: "Notes & Cross-References" },
  { id: "parallel", label: "Parallel Translations" },
  { id: "interlinear", label: "Original Words (Interlinear)" },
  { id: "related", label: "Related" }
];

function compareTranslations(translation: string) {
  return Array.from(new Set([translation, "kjv", "web", translation === "esv" ? "dbs:ENGNASB" : "esv"]));
}

function ChapterNavigation({ book, chapter, translation, position }: {
  book: string; chapter: number; translation: string; position: "top" | "bottom";
}) {
  const currentBook = getBibleBook(book) ?? BIBLE_BOOKS[0];
  const [jumpBookSlug, setJumpBookSlug] = useState(currentBook.slug);
  const [jumpChapter, setJumpChapter] = useState(chapter);
  const jumpBook = BIBLE_BOOKS.find((candidate) => candidate.slug === jumpBookSlug)!;
  const adjacent = getAdjacentChapter(book, chapter);
  const router = useRouter();
  const id = useId();
  const translationQuery = new URLSearchParams({ translation });

  return (
    <nav className="chapterNavigation" aria-label={`${position === "top" ? "Top" : "Bottom"} chapter navigation`}>
      <div className="chapterNeighbor chapterPrevious">
        {adjacent.previous ? <Link prefetch={false} rel="prev" href={`${adjacent.previous.path}?${translationQuery}` as Route}>
          <span>← Previous</span><small>{adjacent.previous.book} {adjacent.previous.chapter}</small>
        </Link> : <span className="muted">Beginning of the Bible</span>}
      </div>
      <form className="chapterJump" onSubmit={(event) => {
        event.preventDefault();
        router.push(`/passage/${jumpBook.slug}/${jumpChapter}?${translationQuery}`);
      }}>
        <label className="srOnly" htmlFor={`${id}-book`}>Book</label>
        <select id={`${id}-book`} value={jumpBookSlug} onChange={(event) => {
          setJumpBookSlug(event.target.value);
          setJumpChapter(1);
        }}>
          {BIBLE_BOOKS.map((candidate) => <option key={candidate.slug} value={candidate.slug}>{candidate.name}</option>)}
        </select>
        <label className="srOnly" htmlFor={`${id}-chapter`}>Chapter</label>
        <select id={`${id}-chapter`} value={jumpChapter} onChange={(event) => setJumpChapter(Number(event.target.value))}>
          {Array.from({ length: jumpBook.chapters }, (_, index) => index + 1).map((number) => <option key={number} value={number}>{number}</option>)}
        </select>
        <button type="submit">Go</button>
      </form>
      <div className="chapterNeighbor chapterNext">
        {adjacent.next ? <Link prefetch={false} rel="next" href={`${adjacent.next.path}?${translationQuery}` as Route}>
          <span>Next →</span><small>{adjacent.next.book} {adjacent.next.chapter}</small>
        </Link> : <span className="muted">End of the Bible</span>}
      </div>
    </nav>
  );
}

function LinkedNote({ text, translation }: { text: string; translation: string }) {
  return <>{tokenizeScriptureReferences(text).map((token, index) => {
    const path = token.reference ? buildPassagePath(token.reference, translation) : null;
    return path ? <Link key={index} href={path as Route} prefetch={false} aria-label={`Read ${token.reference}`}>{token.text}</Link> : token.text;
  })}</>;
}

function VerseStudyDrawer({ verse, reference, source, onClose, allowRepeatedEsv }: {
  verse: ReaderVerse; reference: string; source: BibleSourceInfo; onClose: () => void; allowRepeatedEsv: boolean;
}) {
  const [tab, setTab] = useState<Tab>("notes");
  const [relatedOpened, setRelatedOpened] = useState(false);
  const [parallel, setParallel] = useState<CompareResponse | null>(null);
  const [words, setWords] = useState<OriginalWords | null>(null);
  const [parallelLoading, setParallelLoading] = useState(false);
  const [wordsLoading, setWordsLoading] = useState(false);
  const [parallelError, setParallelError] = useState("");
  const [wordsError, setWordsError] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const parallelRequest = useRef<AbortController | null>(null);
  const wordsRequest = useRef<AbortController | null>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const tabButtons = useRef<Array<HTMLButtonElement | null>>([]);
  const id = useId();
  const translation = source.translation;
  const verseQuery = new URLSearchParams({ ref: reference, translation });
  const compareQuery = new URLSearchParams({ ref: reference, translations: compareTranslations(translation).join(",") });

  useEffect(() => {
    closeButton.current?.focus({ preventScroll: true });
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !document.querySelector(".quickJumpBackdrop, .displayMenuPopover")) { event.preventDefault(); onClose(); }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      parallelRequest.current?.abort();
      wordsRequest.current?.abort();
    };
  }, [onClose]);

  // These requests live in explicit user actions, never in selection effects.
  async function loadParallel() {
    if (parallel || parallelRequest.current) return;
    const controller = new AbortController();
    parallelRequest.current = controller;
    setParallelLoading(true);
    setParallelError("");
    try {
      const response = await fetch("/api/verse-compare", {
        method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store",
        signal: controller.signal,
        body: JSON.stringify({ reference, translations: compareTranslations(translation) })
      });
      const payload = await response.json();
      if (!response.ok || !Array.isArray(payload.columns)) throw new Error(payload.error || "Unable to load parallel translations.");
      if (!controller.signal.aborted) setParallel(payload);
    } catch (error) {
      if (!controller.signal.aborted) setParallelError(error instanceof Error ? error.message : "Unable to load parallel translations.");
    } finally {
      if (!controller.signal.aborted) { parallelRequest.current = null; setParallelLoading(false); }
    }
  }

  async function loadWords() {
    if (words || wordsRequest.current) return;
    const controller = new AbortController();
    wordsRequest.current = controller;
    setWordsLoading(true);
    setWordsError("");
    try {
      const response = await fetch("/api/word-lens", {
        method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store",
        signal: controller.signal, body: JSON.stringify({ reference, translation })
      });
      const payload = await response.json();
      if (!response.ok || !Array.isArray(payload.rows) || !payload.originalSource) throw new Error(payload.error || "Unable to load original words.");
      if (!controller.signal.aborted) setWords(payload);
    } catch (error) {
      if (!controller.signal.aborted) setWordsError(error instanceof Error ? error.message : "Unable to load original words.");
    } finally {
      if (!controller.signal.aborted) { wordsRequest.current = null; setWordsLoading(false); }
    }
  }

  async function copyVerse() {
    try {
      await navigator.clipboard.writeText(`${reference} (${source.title})\n${verse.text.trim()}\n\n${source.copyright || `Scripture text: ${source.title}.`}`);
      setCopyStatus("Verse copied with attribution.");
    } catch {
      setCopyStatus("Copy is unavailable. You can select and copy the verse from the chapter.");
    }
  }

  return (
    <aside id="verse-study-drawer" className="verseStudyDrawer" aria-labelledby={`${id}-heading`}>
      <div className="verseDrawerHeader">
        <div><p className="readerEyebrow">Verse study</p><h2 id={`${id}-heading`}>{reference}</h2></div>
        <button type="button" className="secondary" ref={closeButton} onClick={onClose}>Close</button>
      </div>
      <button type="button" className="secondary verseCopyButton" onClick={() => void copyVerse()}>Copy verse</button>
      <p role="status" className="muted readerStatus">{copyStatus}</p>
      <nav className="scriptureActions" aria-label="Study selected verse">
        <Link prefetch={false} href={`/compare?${compareQuery}`}>Compare</Link>
        <Link prefetch={false} href={`/word-lens?${verseQuery}`}>Full Interlinear</Link>
        <Link prefetch={false} href={`/study?${verseQuery}`}>Study</Link>
        <Link prefetch={false} href={`/memorize?${verseQuery}`}>Memorize</Link>
      </nav>
      <div className="verseDrawerTabs" role="tablist" aria-label="Verse study tools">
        {TABS.map((item, index) => (
          <button key={item.id} ref={(element) => { tabButtons.current[index] = element; }}
            type="button" role="tab" id={`${id}-${item.id}-tab`} aria-controls={`${id}-${item.id}-panel`}
            aria-selected={tab === item.id} tabIndex={tab === item.id ? 0 : -1}
            onKeyDown={(event) => {
              let next = index;
              if (event.key === "ArrowRight") next = (index + 1) % TABS.length;
              else if (event.key === "ArrowLeft") next = (index + TABS.length - 1) % TABS.length;
              else if (event.key === "Home") next = 0;
              else if (event.key === "End") next = TABS.length - 1;
              else return;
              event.preventDefault();
              tabButtons.current[next]?.focus();
            }}
            onClick={() => {
              setTab(item.id);
              if (item.id === "parallel") void loadParallel();
              if (item.id === "related") setRelatedOpened(true);
            }}>
            {item.label}
          </button>
        ))}
      </div>
      {TABS.map((item) => (
        <section key={item.id} id={`${id}-${item.id}-panel`} role="tabpanel" aria-labelledby={`${id}-${item.id}-tab`}
          hidden={tab !== item.id} tabIndex={0} className="verseDrawerContent">
          {item.id === "notes" ? <>
            {verse.notes.length ? verse.notes.map((note, index) => (
              <div className="verseDrawerNote" key={index}>
                <h3>{note.kind === "crossref" ? "Cross-reference" : "Footnote"}{note.caller && note.caller !== "+" ? ` (${note.caller})` : ""}</h3>
                <p dir="auto"><LinkedNote text={note.text} translation={translation} /></p>
              </div>
            )) : <p className="muted">This edition has no footnotes or cross-references for this verse. Read the surrounding verses for context.</p>}
            <ScriptureAttribution source={source} />
          </> : item.id === "parallel" ? <>
            {parallelLoading ? <p role="status">Loading translations…</p> : null}
            {parallelError ? <div><p role="alert">{parallelError}</p><button type="button" onClick={() => void loadParallel()}>Retry translations</button></div> : null}
            {parallel?.columns.map((column, index) => (
              <div className="drawerParallelTranslation" key={`${column.translation}-${index}`}>
                <h3>{column.translationName}</h3>
                {column.source?.provider === "esv" && !allowRepeatedEsv ? <p className="muted">To keep quotations within ESV usage limits, <button type="button" className="linkButton" onClick={onClose}>read this verse in the chapter</button>, or open the full comparison below.</p>
                  : column.verses.length ? <p className="drawerScripture" dir={column.source?.direction} lang={column.source?.languageIso}>{column.verses.map((row) => row.text).join(" ")}</p>
                  : <p className="muted">{column.unavailableReason || "This verse is unavailable in this edition."}</p>}
                <ScriptureAttribution source={column.source} />
              </div>
            ))}
            <Link prefetch={false} href={`/compare?${compareQuery}`}>Open full parallel comparison →</Link>
          </> : item.id === "related" ? (
            relatedOpened ? <RelatedVersePreviews reference={reference} translation={translation} /> : null
          ) : <>
            <p className="muted">AI alignments are assistive suggestions and may be mistaken. Strong’s lexicon glosses come from lexical data and are labeled separately. Read these helps alongside Scripture in context.</p>
            {!words ? <>
              <p className="muted">Loading original words uses your interlinear allowance.</p>
              <button type="button" onClick={() => void loadWords()} disabled={wordsLoading}>{wordsLoading ? "Loading original words…" : "Load original words"}</button>
            </> : null}
            {wordsLoading ? <p role="status">Preparing original words…</p> : null}
            {wordsError ? <p role="alert">{wordsError}</p> : null}
            {words ? <>
              {words.notice ? <p className="muted">{words.notice}</p> : null}
              <ol className="drawerWordTiles" dir={words.originalSource.direction} aria-label="Original language words">
                {words.rows.map((row) => (
                  <li key={row.position}>
                    <span className="srOnly">Original: </span><bdi className="drawerOriginal" dir={words.originalSource.direction} lang={words.originalSource.languageIso}>{row.original}</bdi>
                    <span dir="ltr"><span className="srOnly">Transliteration: </span>{row.transliteration || "—"}</span>
                    <span dir="auto"><span className="srOnly">Gloss: </span>{row.aiTranslation || "Unmapped"}</span>
                    <small dir="ltr" className="muted">{row.glossSource === "ai_aligned" ? "AI alignment" : row.glossSource === "lexicon_fallback" ? "Strong’s lexicon" : "Unmapped"}</small>
                    {row.strongNormalized ? <Link dir="ltr" prefetch={false} href={`/word-analytics?strong=${encodeURIComponent(row.strongNormalized)}`}>{row.strongNormalized}</Link> : null}
                  </li>
                ))}
              </ol>
              <ScriptureAttribution source={words.originalSource} />
            </> : null}
            <p><Link prefetch={false} href={`/word-lens?${verseQuery}`}>Open full interlinear →</Link></p>
          </>}
        </section>
      ))}
    </aside>
  );
}

export function PassageReader({ book, chapter, data, highlightRange, allowRepeatedEsv = true }: {
  book: string;
  chapter: number;
  data: ChapterData;
  highlightRange: { start: number; end: number } | null;
  allowRepeatedEsv?: boolean;
}) {
  const router = useRouter();
  const { isOpen: quickJumpOpen } = useQuickJump();
  const [selectedVerse, setSelectedVerse] = useState<ReaderVerse | null>(null);
  const verseElements = useRef(new Map<number, HTMLSpanElement>());
  const selectedNumber = useRef<number | null>(null);
  const closeDrawer = useCallback(() => {
    setSelectedVerse(null);
    if (selectedNumber.current !== null) verseElements.current.get(selectedNumber.current)?.focus({ preventScroll: true });
    selectedNumber.current = null;
  }, []);
  const translation = data.source.translation;

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey ||
        quickJumpOpen || isEditableTarget(event.target) || document.querySelector(".displayMenuPopover")) return;
      if (event.target instanceof Element && event.target.closest("form") && event.target.closest('button, a, [role="button"], [role="link"]')) return;
      if (event.key === "[" || event.key === "]") {
        const adjacent = getAdjacentChapter(book, chapter);
        const destination = event.key === "[" ? adjacent.previous : adjacent.next;
        if (destination) {
          event.preventDefault();
          router.push(`${destination.path}?${new URLSearchParams({ translation })}` as Route);
        }
        return;
      }
      if (!["j", "k", "ArrowDown", "ArrowUp"].includes(event.key) || !data.verses.length) return;
      event.preventDefault();
      const forwards = event.key === "j" || event.key === "ArrowDown";
      const current = data.verses.findIndex((verse) => verse.verse === selectedNumber.current);
      const index = current < 0 ? (forwards ? 0 : data.verses.length - 1)
        : Math.max(0, Math.min(data.verses.length - 1, current + (forwards ? 1 : -1)));
      const verse = data.verses[index];
      selectedNumber.current = verse.verse;
      setSelectedVerse(verse);
      verseElements.current.get(verse.verse)?.scrollIntoView({
        block: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"
      });
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [book, chapter, data.verses, translation, quickJumpOpen, router]);

  const groups: Array<{ paragraph: number; verses: ReaderVerse[] }> = [];
  for (const verse of data.verses) {
    const last = groups[groups.length - 1];
    if (last?.paragraph === verse.paragraph) last.verses.push(verse);
    else groups.push({ paragraph: verse.paragraph, verses: [verse] });
  }

  return (
    <section className={`passageReader${selectedVerse ? " hasVerseDrawer" : ""}`}>
      <div className="readerMain">
        <header className="readerHeading">
          <div><Link href={`/read?${new URLSearchParams({ translation })}`}>All books</Link><h1>{data.reference}</h1></div>
          <PassageVersionSelect currentValue={translation} />
        </header>
        <ChapterNavigation book={book} chapter={chapter} translation={translation} position="top" />
        <article className="card readerChapter" aria-label={data.reference}>
          <p className="muted readerSelectionHint">Select a verse to study · j/k step verses · [ / ] chapters · / quick jump</p>
          <div className="paragraphList scriptureText readerScripture" dir={data.source.direction} lang={data.source.languageIso}>
            {groups.map((group, index) => (
              <p className="paragraphText" key={`${group.paragraph}-${index}`}>
                {group.verses.map((verse) => {
                  const highlighted = highlightRange && verse.verse >= highlightRange.start && verse.verse <= highlightRange.end;
                  const selected = verse.verse === selectedVerse?.verse;
                  function selectVerse() { selectedNumber.current = verse.verse; setSelectedVerse(verse); }
                  return <span key={verse.verse}>
                    <span role="button" tabIndex={0} id={`verse-${verse.verse}`}
                      ref={(element) => { if (element) verseElements.current.set(verse.verse, element); else verseElements.current.delete(verse.verse); }}
                      className={`verseInline readerVerse${highlighted ? " highlightInline" : ""}${selected ? " readerVerseSelected" : ""}`}
                      aria-label={`${book} ${chapter}:${verse.verse}: ${verse.text.trim()}`}
                      aria-expanded={selected} aria-controls={selected ? "verse-study-drawer" : undefined}
                      onClick={selectVerse} onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") { event.preventDefault(); selectVerse(); }
                      }}>
                      <span className="verseNumber">{verse.verse}</span>{" "}{verse.text.trim()}
                      {verse.notes.length ? <sup className="noteCounter" aria-label={`${verse.notes.length} notes`}>·</sup> : null}
                    </span>{" "}
                  </span>;
                })}
              </p>
            ))}
          </div>
          <ScriptureAttribution source={data.source} />
        </article>
        <ChapterNavigation book={book} chapter={chapter} translation={translation} position="bottom" />
      </div>
      {selectedVerse ? <VerseStudyDrawer key={selectedVerse.verse} verse={selectedVerse}
        reference={`${book} ${chapter}:${selectedVerse.verse}`} source={data.source} onClose={closeDrawer} allowRepeatedEsv={allowRepeatedEsv} /> : null}
    </section>
  );
}
