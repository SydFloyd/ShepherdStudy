"use client";

import Link from "next/link";
import type { Route } from "next";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";

import { CrossReferencePreviews } from "@/components/cross-reference-previews";
import { LexiconPeek, useLexiconPeek } from "@/components/lexicon-peek";
import { PassageVersionSelect } from "@/components/passage-version-select";
import { ScriptureAttribution } from "@/components/scripture-attribution";
import { RelatedVersePreviews } from "@/components/semantic-verse-previews";
import { useQuickJump } from "@/components/quick-jump-palette";
import { useReadingBookmarks } from "@/hooks/use-reading-state";
import { isOldTestamentBook, type BibleSourceInfo } from "@/lib/bible";
import { BIBLE_BOOKS, getAdjacentChapter, getBibleBook, type BibleBook } from "@/lib/bible-books";
import { splitHighlightSegments, type HighlightSegment } from "@/lib/bible-search-query";
import { isEditableTarget } from "@/lib/keyboard-navigation";
import { saveLastRead, toggleBookmark } from "@/lib/reading-bookmarks";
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
  mode?: "lexical" | "ai";
  cached?: boolean;
  originalSource: BibleSourceInfo;
  notice: string | null;
  rows: Array<{
    position: number;
    original: string;
    transliteration: string;
    aiTranslation: string;
    glossSource: WordLensGlossSource;
    strongNormalized: string | null;
    strongsDef?: string;
    long?: string;
  }>;
};

type Tab = "notes" | "parallel" | "interlinear" | "related";
const TABS: Array<{ id: Tab; label: string }> = [
  { id: "notes", label: "Notes & Cross-References" },
  { id: "related", label: "Related" },
  { id: "parallel", label: "Parallel Translations" },
  { id: "interlinear", label: "Original Words (Interlinear)" }
];

function compareTranslations(translation: string) {
  return Array.from(new Set([translation, "kjv", "web", translation === "esv" ? "dbs:ENGNASB" : "esv"]));
}

function ChapterNavigation({ book, chapter, translation, parallelTranslation, position }: {
  book: string; chapter: number; translation: string; parallelTranslation?: string; position: "top" | "bottom";
}) {
  const currentBook = getBibleBook(book) ?? BIBLE_BOOKS[0];
  const [jumpBookSlug, setJumpBookSlug] = useState(currentBook.slug);
  const [jumpChapter, setJumpChapter] = useState(chapter);
  const jumpBook = BIBLE_BOOKS.find((candidate) => candidate.slug === jumpBookSlug)!;
  const adjacent = getAdjacentChapter(book, chapter);
  const router = useRouter();
  const id = useId();
  const translationQuery = new URLSearchParams({ translation });
  if (parallelTranslation) translationQuery.set("parallel", parallelTranslation);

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

function VerseStudyDrawer({ verse, reference, book, chapter, source, onClose, allowRepeatedEsv }: {
  verse: ReaderVerse; reference: string; source: BibleSourceInfo; onClose: () => void; allowRepeatedEsv: boolean;
  book: BibleBook | null; chapter: number;
}) {
  const [tab, setTab] = useState<Tab>("notes");
  const [relatedOpened, setRelatedOpened] = useState(false);
  const [parallel, setParallel] = useState<CompareResponse | null>(null);
  const [words, setWords] = useState<OriginalWords | null>(null);
  const [parallelLoading, setParallelLoading] = useState(false);
  const [wordsLoading, setWordsLoading] = useState(false);
  const [parallelError, setParallelError] = useState("");
  const [wordsError, setWordsError] = useState("");
  const [actionStatus, setActionStatus] = useState("");
  const bookmarks = useReadingBookmarks();
  const { peek, panelId, close: closePeek, reset: resetPeek, triggerProps } = useLexiconPeek();
  const parallelRequest = useRef<AbortController | null>(null);
  const wordsRequest = useRef<AbortController | null>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const tabButtons = useRef<Array<HTMLButtonElement | null>>([]);
  const id = useId();
  const translation = source.translation;
  const bookmarkReference = book ? `${book.name} ${chapter}:${verse.verse}` : reference;
  const bookmarked = bookmarks.some((bookmark) => bookmark.reference === bookmarkReference);
  const verseQuery = new URLSearchParams({ ref: reference, translation });
  const interlinearQuery = new URLSearchParams({ ref: reference, translation, mode: "lexical" });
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

  async function loadWords(mode: "lexical" | "ai" = "lexical") {
    if ((words && mode === "lexical") || wordsRequest.current) return;
    const controller = new AbortController();
    wordsRequest.current = controller;
    setWordsLoading(true);
    setWordsError("");
    try {
      const response = await fetch("/api/word-lens", {
        method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store",
        signal: controller.signal, body: JSON.stringify({ reference, translation, mode })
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
      setActionStatus("Verse copied with attribution.");
    } catch {
      setActionStatus("Copy is unavailable. You can select and copy the verse from the chapter.");
    }
  }

  function bookmarkVerse() {
    if (!book) return;
    const saved = toggleBookmark({
      reference: bookmarkReference, book: book.name, slug: book.slug, chapter, verse: verse.verse,
      translation, excerpt: verse.text
    });
    setActionStatus(saved === null ? "Bookmarks are unavailable in this browser." :
      saved ? "Bookmark saved on this device." : "Bookmark removed.");
  }

  return (
    <aside id="verse-study-drawer" className="verseStudyDrawer" aria-labelledby={`${id}-heading`}>
      <div className="verseDrawerHeader">
        <div><p className="readerEyebrow">Verse study</p><h2 id={`${id}-heading`}>{reference}</h2></div>
        <button type="button" className="secondary" ref={closeButton} onClick={onClose}>Close</button>
      </div>
      <div className="verseDrawerActions">
        <button type="button" className="secondary verseCopyButton" onClick={() => void copyVerse()}>Copy verse</button>
        {book ? <button type="button" className="secondary" aria-pressed={bookmarked} onClick={bookmarkVerse}>
          {bookmarked ? "Bookmarked" : "Bookmark"}
        </button> : null}
      </div>
      <p role="status" className="muted readerStatus">{actionStatus}</p>
      <nav className="scriptureActions" aria-label="Study selected verse">
        <Link prefetch={false} href={`/compare?${compareQuery}`}>Compare</Link>
        <Link prefetch={false} href={`/word-lens?${interlinearQuery}`}>Full Interlinear</Link>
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
              if (item.id !== "interlinear") resetPeek();
              if (item.id === "parallel") void loadParallel();
              if (item.id === "interlinear") void loadWords();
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
            {verse.notes.map((note, index) => (
              <div className="verseDrawerNote" key={index}>
                <h3>{note.kind === "crossref" ? "Cross-reference" : "Footnote"}{note.caller && note.caller !== "+" ? ` (${note.caller})` : ""}</h3>
                <p dir="auto"><LinkedNote text={note.text} translation={translation} /></p>
              </div>
            ))}
            {verse.notes.length ? <ScriptureAttribution source={source} /> : null}
            <CrossReferencePreviews key={`${reference}:${translation}`} reference={reference} translation={translation} />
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
            {wordsLoading ? <p role="status">Loading original words…</p> : null}
            {wordsError ? <div><p role="alert">{wordsError}</p>
              {!words ? <button type="button" className="secondary" disabled={wordsLoading} onClick={() => void loadWords()}>Retry original words</button> : null}
            </div> : null}
            {words ? <>
              {words.mode === "lexical" ? <div className="wordLensModeBar">
                <button type="button" className="secondary" disabled={wordsLoading} onClick={() => void loadWords("ai")}>AI-Align to {source.title}</button>
                <small className="muted">Uses your interlinear AI allowance.</small>
              </div> : words.cached ? <span className="interlinearModeBadge">AI-aligned (cached)</span> : null}
              {words.notice ? <p className="muted">{words.notice}</p> : null}
              <ol className="drawerWordTiles" dir={words.originalSource.direction} aria-label="Original language words">
                {words.rows.map((row) => (
                  <li key={row.position}>
                    <span className="srOnly">Original: </span><bdi className="drawerOriginal" dir={words.originalSource.direction} lang={words.originalSource.languageIso}>{row.original}</bdi>
                    <span dir="ltr"><span className="srOnly">Transliteration: </span>{row.transliteration || "—"}</span>
                    <span dir="auto"><span className="srOnly">Gloss: </span>{row.aiTranslation || "Unmapped"}</span>
                    <small dir="ltr" className="muted">{row.glossSource === "ai_aligned" ? "AI alignment" : row.glossSource === "lexicon_fallback" ? "Strong’s lexicon" : "Unmapped"}</small>
                    {row.long ? <small dir="ltr">{row.long}</small> : null}
                    {row.strongsDef ? <details dir="ltr"><summary>Definition</summary>{row.strongsDef}</details> : null}
                    {row.strongNormalized ? <div dir="ltr" className="strongLinkActions">
                      <Link prefetch={false} href={`/word-analytics?strong=${encodeURIComponent(row.strongNormalized)}`}>{row.strongNormalized}</Link>
                      <button type="button" className="secondary lexiconPeekTrigger"
                        {...triggerProps(row.strongNormalized, `${id}-peek-${row.position}`)}>Peek</button>
                    </div> : null}
                  </li>
                ))}
              </ol>
              {peek ? <LexiconPeek key={peek.trigger.id} id={panelId} strong={peek.strong} onClose={closePeek} /> : null}
              <ScriptureAttribution source={words.originalSource} />
            </> : null}
            <p><Link prefetch={false} href={`/word-lens?${interlinearQuery}`}>Open full interlinear →</Link></p>
          </>}
        </section>
      ))}
    </aside>
  );
}

export function PassageReader({ book, chapter, data, parallelData, parallelTranslation, parallelError, highlightRange, allowRepeatedEsv = true }: {
  book: string;
  chapter: number;
  data: ChapterData;
  parallelData?: ChapterData | null;
  parallelTranslation?: string;
  parallelError?: string;
  highlightRange: { start: number; end: number } | null;
  allowRepeatedEsv?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { isOpen: quickJumpOpen } = useQuickJump();
  const [selectedVerse, setSelectedVerse] = useState<ReaderVerse | null>(null);
  const [selectedColumn, setSelectedColumn] = useState(0);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const findId = useId();
  const findButton = useRef<HTMLButtonElement>(null);
  const findInput = useRef<HTMLInputElement>(null);
  const verseElements = useRef(new Map<number, HTMLSpanElement>());
  const parallelVerseElements = useRef(new Map<number, HTMLSpanElement>());
  const selectedNumber = useRef<number | null>(null);
  const closeDrawer = useCallback(() => {
    setSelectedVerse(null);
    if (selectedNumber.current !== null) {
      const element = (selectedColumn === 1 ? parallelVerseElements : verseElements).current.get(selectedNumber.current)
        ?? verseElements.current.get(selectedNumber.current);
      element?.focus({ preventScroll: true });
    }
    selectedNumber.current = null;
  }, [selectedColumn]);
  const translation = data.source.translation;
  const canonicalBook = getBibleBook(book);
  const originalTranslation = isOldTestamentBook(book) ? "uhb" : "ugnt";
  const primaryByVerse = useMemo(() => new Map(data.verses.map((verse) => [verse.verse, verse])), [data.verses]);
  const parallelByVerse = useMemo(() => new Map(parallelData?.verses.map((verse) => [verse.verse, verse])), [parallelData]);
  const verseNumbers = useMemo(() => Array.from(new Set([...primaryByVerse.keys(), ...parallelByVerse.keys()])).sort((a, b) => a - b), [primaryByVerse, parallelByVerse]);
  const findTerm = findQuery.trim();
  const findMatches = useMemo(() => {
    if (!findTerm) return null;
    const segments = new Map<ReaderVerse, HighlightSegment[]>();
    const numbers = new Set<number>();
    for (const verse of [...data.verses, ...(parallelData?.verses ?? [])]) {
      const parts = splitHighlightSegments(verse.text.trim(), [findTerm], { mode: "smart" });
      if (!parts.some((part) => part.highlight)) continue;
      segments.set(verse, parts);
      numbers.add(verse.verse);
    }
    return { segments, numbers };
  }, [data.verses, parallelData?.verses, findTerm]);
  const visibleVerseNumbers = useMemo(() => findMatches ? verseNumbers.filter((number) => findMatches.numbers.has(number)) : verseNumbers,
    [findMatches, verseNumbers]);
  const navigableVerses = useMemo(() => visibleVerseNumbers.map((number) => primaryByVerse.get(number) ?? parallelByVerse.get(number)!),
    [visibleVerseNumbers, primaryByVerse, parallelByVerse]);

  function renderVerseText(verse: ReaderVerse) {
    return findMatches?.segments.get(verse)?.map((part, index) => part.highlight
      ? <mark key={index}>{part.text}</mark> : part.text) ?? verse.text.trim();
  }

  const closeFind = useCallback(() => {
    setFindOpen(false);
    setFindQuery("");
    findButton.current?.focus();
  }, []);

  useEffect(() => {
    if (findOpen) findInput.current?.focus();
  }, [findOpen]);

  function changeParallel(value?: string) {
    const query = new URLSearchParams(searchParams.toString());
    if (value && value !== translation) query.set("parallel", value);
    else query.delete("parallel");
    router.push(`${pathname}?${query}` as Route);
  }

  useEffect(() => {
    if (canonicalBook) saveLastRead({ book: canonicalBook.name, slug: canonicalBook.slug, chapter, translation });
  }, [canonicalBook, chapter, translation]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey ||
        quickJumpOpen || document.querySelector(".displayMenuPopover")) return;
      if (event.key === "Escape" && findOpen && !selectedVerse) {
        event.preventDefault();
        closeFind();
        return;
      }
      if (isEditableTarget(event.target)) return;
      if (event.target instanceof Element && event.target.closest("form") && event.target.closest('button, a, [role="button"], [role="link"]')) return;
      if (event.key === "[" || event.key === "]") {
        const adjacent = getAdjacentChapter(book, chapter);
        const destination = event.key === "[" ? adjacent.previous : adjacent.next;
        if (destination) {
          event.preventDefault();
          const query = new URLSearchParams({ translation });
          if (parallelTranslation) query.set("parallel", parallelTranslation);
          router.push(`${destination.path}?${query}` as Route);
        }
        return;
      }
      if (!["j", "k", "ArrowDown", "ArrowUp"].includes(event.key) || !navigableVerses.length) return;
      event.preventDefault();
      const forwards = event.key === "j" || event.key === "ArrowDown";
      const current = navigableVerses.findIndex((verse) => verse.verse === selectedNumber.current);
      const index = current < 0 ? (forwards ? 0 : navigableVerses.length - 1)
        : Math.max(0, Math.min(navigableVerses.length - 1, current + (forwards ? 1 : -1)));
      const number = navigableVerses[index].verse;
      const verse = (selectedColumn === 1 ? parallelByVerse : primaryByVerse).get(number) ?? navigableVerses[index];
      const nextColumn = parallelByVerse.get(number) === verse ? 1 : 0;
      setSelectedColumn(nextColumn);
      selectedNumber.current = verse.verse;
      setSelectedVerse(verse);
      const element = (nextColumn === 1 ? parallelVerseElements : verseElements).current.get(verse.verse)
        ?? verseElements.current.get(verse.verse);
      element?.scrollIntoView({
        block: "nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"
      });
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [book, chapter, navigableVerses, primaryByVerse, parallelByVerse, selectedColumn, selectedVerse, translation, parallelTranslation,
    quickJumpOpen, router, findOpen, closeFind]);

  const groups: Array<{ paragraph: number; verses: ReaderVerse[] }> = [];
  for (const verse of data.verses) {
    if (findMatches && !findMatches.numbers.has(verse.verse)) continue;
    const last = groups[groups.length - 1];
    if (last?.paragraph === verse.paragraph) last.verses.push(verse);
    else groups.push({ paragraph: verse.paragraph, verses: [verse] });
  }

  return (
    <section className={`passageReader${parallelData ? " hasParallelChapter" : ""}${selectedVerse ? " hasVerseDrawer" : ""}`}>
      <div className="readerMain">
        <header className="readerHeading">
          <div><Link href={`/read?${new URLSearchParams({ translation })}`}>All books</Link><h1>{data.reference}</h1></div>
          <div className="readerVersionControls">
            <PassageVersionSelect currentValue={translation} />
            {parallelTranslation ? <>
              <PassageVersionSelect currentValue={parallelTranslation} paramName="parallel" />
              <button type="button" className="secondary" onClick={() => changeParallel()}>Close parallel</button>
            </> : <button type="button" className="secondary" onClick={() => changeParallel(translation === "web" ? "kjv" : "web")}>+ Parallel</button>}
            {translation !== originalTranslation && parallelTranslation !== originalTranslation ? <button type="button" className="secondary" onClick={() => changeParallel(originalTranslation)}>
              {originalTranslation === "uhb" ? "Original Hebrew (UHB)" : "Original Greek (UGNT)"}
            </button> : null}
            <button type="button" className="secondary" ref={findButton} aria-expanded={findOpen}
              aria-controls={findOpen ? findId : undefined} onClick={() => findOpen ? closeFind() : setFindOpen(true)}>Find in chapter</button>
          </div>
        </header>
        <ChapterNavigation book={book} chapter={chapter} translation={translation} parallelTranslation={parallelTranslation} position="top" />
        <article className="card readerChapter" aria-label={data.reference}>
          {findOpen ? <form className="chapterFind" role="search" id={findId} aria-label="Find in chapter"
            onSubmit={(event) => event.preventDefault()}
            onKeyDown={(event) => {
              if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              event.stopPropagation();
              closeFind();
            }}>
            <label className="srOnly" htmlFor={`${findId}-input`}>Find in chapter</label>
            <input id={`${findId}-input`} type="search" ref={findInput} value={findQuery} maxLength={160} placeholder="Word or phrase"
              onChange={(event) => {
                setFindQuery(event.target.value);
                setSelectedVerse(null);
                selectedNumber.current = null;
              }} />
            <button type="button" className="secondary" disabled={!findQuery} onClick={() => {
              setFindQuery("");
              findInput.current?.focus();
            }}>Clear</button>
            <p className="muted" role="status">{findMatches
              ? `${visibleVerseNumbers.length} matching verse${visibleVerseNumbers.length === 1 ? "" : "s"} in this chapter` : ""}</p>
          </form> : null}
          <p className="muted readerSelectionHint">Select a verse to study · j/k step verses · [ / ] chapters · / quick jump</p>
          {parallelError ? <p role="status" className="parallelChapterError">Parallel chapter unavailable: {parallelError}</p> : null}
          {parallelData ? <div className="parallelChapterGrid readerScripture" aria-label="Side-by-side parallel chapter">
            <div className="parallelColumnHeading" dir={data.source.direction} lang={data.source.languageIso}>{data.translationName}</div>
            <div className="parallelColumnHeading" dir={parallelData.source.direction} lang={parallelData.source.languageIso}>{parallelData.translationName}</div>
            {visibleVerseNumbers.map((number) => <div className="parallelVersePair" key={number} data-verse={number}>
              {[data, parallelData].map((column, columnIndex) => {
                const verse = (columnIndex === 0 ? primaryByVerse : parallelByVerse).get(number);
                const highlighted = highlightRange && number >= highlightRange.start && number <= highlightRange.end;
                const selected = number === selectedVerse?.verse;
                function selectVerse() { if (verse) { selectedNumber.current = number; setSelectedColumn(columnIndex); setSelectedVerse(verse); } }
                return <div key={columnIndex} className="parallelVerseCell" dir={column.source.direction} lang={column.source.languageIso}>
                  <span className="parallelVerseLabel">{column.translationName}</span>
                  {verse ? <span role="button" tabIndex={0} id={`${columnIndex === 0 ? "verse" : "parallel-verse"}-${number}`}
                    ref={(element) => {
                      const elements = columnIndex === 0 ? verseElements.current : parallelVerseElements.current;
                      if (element) elements.set(number, element); else elements.delete(number);
                    }}
                    className={`scriptureText readerVerse${highlighted ? " highlightInline" : ""}${selected ? " readerVerseSelected" : ""}`}
                    aria-label={`${book} ${chapter}:${number} (${column.translationName}): ${verse.text.trim()}`}
                    aria-expanded={selected} aria-controls={selected ? "verse-study-drawer" : undefined}
                    onClick={selectVerse} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); selectVerse(); } }}>
                    <span className="verseNumber">{number}</span>{" "}{renderVerseText(verse)}
                    {verse.notes.length ? <sup className="noteCounter" aria-label={`${verse.notes.length} notes`}>·</sup> : null}
                  </span> : <span className="muted">Verse {number} is unavailable in this edition.</span>}
                </div>;
              })}
            </div>)}
          </div> : <div className="paragraphList scriptureText readerScripture" dir={data.source.direction} lang={data.source.languageIso}>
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
                      <span className="verseNumber">{verse.verse}</span>{" "}{renderVerseText(verse)}
                      {verse.notes.length ? <sup className="noteCounter" aria-label={`${verse.notes.length} notes`}>·</sup> : null}
                    </span>{" "}
                  </span>;
                })}
              </p>
            ))}
          </div>}
          <div className="chapterAttributions"><ScriptureAttribution source={data.source} />
          {parallelData ? <ScriptureAttribution source={parallelData.source} /> : null}</div>
        </article>
        <ChapterNavigation book={book} chapter={chapter} translation={translation} parallelTranslation={parallelTranslation} position="bottom" />
      </div>
      {selectedVerse ? <VerseStudyDrawer key={`${selectedVerse.verse}-${selectedColumn}`} verse={selectedVerse}
        reference={`${book} ${chapter}:${selectedVerse.verse}`} book={canonicalBook} chapter={chapter}
        source={selectedColumn === 1 && parallelData ? parallelData.source : data.source} onClose={closeDrawer} allowRepeatedEsv={allowRepeatedEsv} /> : null}
    </section>
  );
}
