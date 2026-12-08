"use client";

import Link from "next/link";
import type { Route } from "next";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";

import { ScriptureAttribution } from "@/components/scripture-attribution";
import type { BibleSearchResponse, SearchVerseHit } from "@/lib/bible-search";
import { BIBLE_SECTIONS, BOOK_GROUP, parseBibleSearchQuery, resolveSmartSearchClauses, splitHighlightSegments } from "@/lib/bible-search-query";
import type { BibleSearchInput } from "@/lib/bible-search-query";

const sections = Object.entries(BIBLE_SECTIONS);
const matchLabels = {
  smart: "Smart words (word forms)",
  word: "Exact words",
  substring: "Contains text"
};
const quoteTerms = (terms: string[]) => terms.map((term) => `“${term}”`).join(", ");

function VerseActions({ hit }: { hit: Pick<SearchVerseHit, "chapterPath" | "compareHref" | "wordLensHref" | "studyHref"> }) {
  return <div className="scriptureActions">
    <Link href={hit.chapterPath as Route}>Read chapter</Link>
    <Link href={hit.compareHref as Route}>Compare</Link>
    <Link href={hit.wordLensHref as Route}>Interlinear</Link>
    <Link href={hit.studyHref as Route}>Study</Link>
  </div>;
}

function VerseResult({ hit, terms, mode, exactTerms }: {
  hit: SearchVerseHit; terms: string[]; mode?: BibleSearchInput["match"]; exactTerms?: string[];
}) {
  return <article className="card searchVerseResult">
    <div className="searchResultHeading">
      <h3><Link href={hit.chapterPath as Route}>{hit.reference}</Link></h3>
      <div className="searchBadges" aria-label="Matched translations">
        {hit.matchedTranslations.map((translation) => <span key={translation}>{translation.toUpperCase()}</span>)}
      </div>
    </div>
    <p className="scriptureText searchVerseText" lang={hit.source.languageIso} dir={hit.source.direction}>
      {splitHighlightSegments(hit.text, terms, { mode, exactTerms }).map((segment, index) => segment.highlight
        ? <mark key={index}>{segment.text}</mark> : <span key={index}>{segment.text}</span>)}
    </p>
    <VerseActions hit={hit} />
    <ScriptureAttribution source={hit.source} />
  </article>;
}

function SearchContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const paramsString = searchParams.toString();
  const query = searchParams.get("q") ?? "";
  const translation = searchParams.get("translation") ?? "web";
  const testament = searchParams.get("testament") ?? "all";
  const book = searchParams.get("book") ?? "";
  const section = searchParams.get("section") ?? "all";
  const matchParam = searchParams.get("match");
  const match = matchParam === "word" || matchParam === "substring" ? matchParam : "smart";
  const [draft, setDraft] = useState(query);
  const [draftMatch, setDraftMatch] = useState<BibleSearchInput["match"]>(match);
  const [data, setData] = useState<BibleSearchResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  function href(changes: Record<string, string | number>) {
    const params = new URLSearchParams(paramsString);
    for (const [key, value] of Object.entries(changes)) {
      if (value === "") params.delete(key);
      else params.set(key, String(value));
    }
    return `/search?${params}` as Route;
  }

  useEffect(() => {
    setDraft(query);
  }, [query]);

  useEffect(() => {
    setDraftMatch(match);
  }, [match]);

  useEffect(() => {
    setData(null);
    setError(null);
    if (!query.trim()) { setLoading(false); return; }
    const controller = new AbortController();
    setLoading(true);
    async function load() {
      try {
        const response = await fetch(`/api/bible/search?${paramsString}`, { signal: controller.signal });
        const payload = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok) throw new Error(payload.error ?? payload.unavailableReason ?? "Unable to search Scripture.");
        setData(payload as BibleSearchResponse);
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Unable to search Scripture.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [paramsString, query, reloadKey]);

  const direct = data?.mode === "reference" ? data.directReference : null;
  const strong = data?.mode === "strong" ? data.strongMatch : null;
  const parsed = data?.mode === "text" && data.match === "smart" ? parseBibleSearchQuery(data.query) : null;
  const smartClauses = parsed?.mode === "text" ? resolveSmartSearchClauses(parsed) : null;
  const activeSection = sections.find(([id]) => id === section)?.[1];
  const activeFilters = [
    testament === "all" ? "" : testament === "ot" || testament === "nt" ? BOOK_GROUP[testament] : testament,
    section === "all" ? "" : activeSection?.label ?? section,
    book,
    match === "smart" ? "" : matchLabels[match]
  ].filter(Boolean);

  return <section className="grid searchPage">
    <article className="card">
      <h1>Search Scripture</h1>
      <p className="muted">Find a passage, follow a word, or read a phrase in its context. Search and comparison use Scripture data without AI.</p>
      <p><Link href="/word-analytics">Lexicon &amp; Concordance</Link> · Explore Hebrew and Greek roots by English meaning or transliteration.</p>
      <form className="searchForm" onSubmit={(event) => {
        event.preventDefault();
        const nextQuery = draft.trim();
        const nextTranslation =
          ["web", "kjv", "asv", "all"].includes(translation) ? translation : "web";
        const target = href({ q: nextQuery, translation: nextTranslation, page: 1, book: "" });
        if (target === `/search?${paramsString}`) setReloadKey((current) => current + 1);
        else router.push(target, { scroll: false });
      }}>
        <label htmlFor="bible-search">Keywords, reference, or Strong&apos;s number</label>
        <div className="searchInputRow">
          <input id="bible-search" type="search" value={loading ? query : draft} readOnly={loading} maxLength={160} required
            onChange={(event) => setDraft(event.target.value)} placeholder={'"good shepherd", John 3:16, G26'} />
          <button type="submit" disabled={loading || !draft.trim()}>Search</button>
        </div>
        <p className="muted searchHint">Use quotes for exact phrases, <code>OR</code> for alternatives, and <code>-word</code> to exclude a term. Separate terms must appear in the same verse.</p>
        <div className="searchFilters">
          <label>Translation
            <select value={translation} onChange={(event) => router.push(href({ translation: event.target.value, page: 1 }), { scroll: false })}>
              <option value="web">WEB</option><option value="kjv">KJV</option><option value="asv">ASV</option>
              <option value="all">All Local English</option>
              {!["web", "kjv", "asv", "all"].includes(translation) ? <option value={translation}>{translation} (reference)</option> : null}
            </select>
          </label>
          <label>Testament
            <select value={testament} onChange={(event) => router.push(href({ testament: event.target.value, book: "", page: 1 }), { scroll: false })}>
              <option value="all">All</option><option value="ot">Old Testament</option><option value="nt">New Testament</option>
            </select>
          </label>
          <label>Match
            <select value={draftMatch} onChange={(event) => {
              const next = event.target.value as BibleSearchInput["match"];
              setDraftMatch(next);
              window.history.pushState(null, "", href({ match: next === "smart" ? "" : next, page: 1 }));
            }}>
              <option value="smart">{matchLabels.smart}</option>
              <option value="word">{matchLabels.word}</option>
              <option value="substring">{matchLabels.substring}</option>
            </select>
          </label>
        </div>
      </form>
      {activeFilters.length ? <div className="searchActiveFilters">
        <p className="muted"><strong>Active filters</strong> {activeFilters.join(" · ")}</p>
        <Link href={href({ testament: "", book: "", section: "", match: "", page: 1 })} scroll={false}>Clear filters</Link>
      </div> : null}
    </article>

    <div role="status" aria-live="polite">
      {loading ? <p className="muted">Searching Scripture for “{query}”…</p> : null}
      {data && "notice" in data && data.notice ? <p className="muted">{data.notice}</p> : null}
      {data?.mode === "text" ? <p className="searchResultCount">{data.total.toLocaleString()} matching verse{data.total === 1 ? "" : "s"}{translation === "all" ? " across local English editions (one result per verse)" : ""}.</p> : null}
      {data?.mode === "text" && data.ignoredStopWords?.length ? <p className="muted searchHint">
        {smartClauses?.wordFormTerms.length ? `Smart words match word forms for ${quoteTerms(smartClauses.wordFormTerms)}. ` : ""}
        Ignored common {data.ignoredStopWords.length === 1 ? "word" : "words"} {quoteTerms(data.ignoredStopWords)}. Switch to Exact words to include every word.
      </p> : null}
    </div>
    {error ? <p className="card" role="alert">{error}</p> : null}

    {direct ? <article className="card searchReferenceCard">
      <div className="searchResultHeading"><h2>{direct.reference}</h2><span>{direct.translationName}</span></div>
      <div className="scriptureText" dir={direct.source.direction} lang={direct.source.languageIso}>
        {direct.verses.map((verse) => <p key={verse.verse}><span className="verseNumber">{verse.verse}</span> {verse.text}</p>)}
      </div>
      <VerseActions hit={direct} />
      <ScriptureAttribution source={direct.source} />
    </article> : null}

    {strong ? <>
      <article className="card searchLexiconCard">
        <p className="muted">Strong&apos;s Lexicon · {strong.strong}</p>
        <h2><bdi dir="auto">{strong.lemma ?? strong.strong}</bdi>{strong.transliteration ? <span className="searchTransliteration">{strong.transliteration}</span> : null}</h2>
        <p>{strong.definition ?? "No definition is available in the local lexicon."}</p>
        <p>{strong.occurrenceCount.toLocaleString()} word occurrence{strong.occurrenceCount === 1 ? "" : "s"} in the imported {strong.strong.startsWith("G") ? "Greek New Testament" : "Hebrew Old Testament"}.</p>
        <Link href={strong.analyticsHref as Route}>Lexicon &amp; Concordance →</Link>
      </article>
      {strong.samples.length ? <h2>Sample verses</h2> : null}
      {strong.samples.map((hit) => <VerseResult key={hit.reference} hit={hit} terms={[]} />)}
    </> : null}

    {data?.mode === "text" ? <>
      <aside className="card searchSummary" aria-label="Filter matching verses">
        <div className="searchChips">
          <Link className={testament === "all" ? "active" : ""} href={href({ testament: "all", book: "", page: 1 })}>All ({data.summary.ot + data.summary.nt})</Link>
          {(["ot", "nt"] as const).map((group) => <Link key={group} className={testament === group ? "active" : ""}
            href={href({ testament: group, book: "", page: 1 })}>{BOOK_GROUP[group]} ({data.summary[group]})</Link>)}
        </div>
        <p className="muted searchHint" id="search-section-label">Canonical section</p>
        <div className="searchChips" role="group" aria-labelledby="search-section-label">
          <Link className={section === "all" ? "active" : ""} aria-current={section === "all" ? true : undefined}
            href={href({ section: "", book: "", page: 1 })} scroll={false}>All sections</Link>
          {sections.map(([id, { label, minBookOrder, maxBookOrder }]) => {
            const count = data.summary.books.reduce((total, item) =>
              item.bookOrder >= minBookOrder && item.bookOrder <= maxBookOrder ? total + item.count : total, 0);
            return count > 0 ? <Link key={id} className={section === id ? "active" : ""} aria-current={section === id ? true : undefined}
              href={href({ section: section === id ? "" : id, book: "", page: 1 })} scroll={false}>{label} ({count})</Link> : null;
          })}
        </div>
        <p className="muted searchHint">Matching books</p>
        <div className="searchChips">
          <Link className={!book ? "active" : ""} href={href({ book: "", page: 1 })}>All books</Link>
          {data.summary.books.filter((item) =>
            (!activeSection || (item.bookOrder >= activeSection.minBookOrder && item.bookOrder <= activeSection.maxBookOrder)) &&
            (testament === "all" || (testament === "ot" ? item.bookOrder <= 39 : item.bookOrder >= 40)))
            .map((item) => <Link key={item.bookOrder} className={book === item.book ? "active" : ""}
              href={href({ book: item.book, page: 1 })}>{item.book} ({item.count})</Link>)}
        </div>
      </aside>
      {data.relatedNeighborhoods?.length ? <aside className="card searchNeighborhoods" aria-labelledby="search-neighborhood-heading">
        <h2 id="search-neighborhood-heading">Related Meaning Neighborhoods</h2>
        <ul className="searchChips">
          {data.relatedNeighborhoods.map(({ id, label }) => <li key={id}>
            <Link prefetch={false} href={`/explore?${new URLSearchParams({ node: id })}`}>{label}</Link>
          </li>)}
        </ul>
        <Link prefetch={false} href={`/study?${new URLSearchParams({ prompt: data.query })}`}>Explore conceptual/synonym matches in Private AI Study →</Link>
      </aside> : null}
      {data.hits.map((hit) => <VerseResult key={`${hit.bookOrder}:${hit.chapter}:${hit.verse}`}
        hit={hit} terms={data.terms} mode={data.match} exactTerms={smartClauses?.exactTerms} />)}
      {!data.hits.length ? <p className="card">{data.total ? "No verses on this page. Choose a previous page." : "No verses match these terms and filters. Try a shorter phrase or another local translation."}</p> : null}
      {data.total > 0 ? <nav className="searchPagination" aria-label="Search result pages">
        {data.page > 1 ? <Link href={href({ page: data.page - 1 })}>← Previous</Link> : <span />}
        <span>Page {data.page} of {Math.ceil(data.total / data.pageSize)}</span>
        {data.page * data.pageSize < data.total ? <Link href={href({ page: data.page + 1 })}>Next →</Link> : <span />}
      </nav> : null}
    </> : null}
  </section>;
}

export default function SearchPage() {
  return <Suspense fallback={<p className="card">Loading Scripture search…</p>}><SearchContent /></Suspense>;
}
