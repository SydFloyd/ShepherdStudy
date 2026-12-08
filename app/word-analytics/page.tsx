"use client";

import Link from "next/link";
import type { Route } from "next";
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";

import { normalizeLexiconTransliteration, splitDerivationReferences } from "@/lib/lexicon-utils";
import type { LexiconLanguage, LexiconSearchPayload, WordAnalyticsPayload } from "@/lib/word-analytics";

const STARTERS = [
  ["H2617", "chesed · steadfast love"], ["G26", "agape · love"],
  ["G3056", "logos · word"], ["H7462", "ra’ah · shepherd"], ["G5485", "charis · grace"]
];

function Pager({ page, totalPages, loading, onPage, label }: {
  page: number; totalPages: number; loading: boolean; onPage: (page: number) => void; label: string;
}) {
  return <nav className="wordAnalyticsPager" aria-label={label}>
    <button type="button" className="linkButton" disabled={loading || page <= 1} onClick={() => onPage(page - 1)}>← Previous</button>
    <span>Page {page} of {Math.max(1, totalPages)}</span>
    <button type="button" className="linkButton" disabled={loading || page >= totalPages} onClick={() => onPage(page + 1)}>Next →</button>
  </nav>;
}

function OriginalSnippet({ words, position, hebrew }: { words: string[]; position: number; hebrew: boolean }) {
  const start = Math.max(0, position - 6);
  const end = Math.min(words.length, position + 5);
  return <div className="lexiconOriginal">
    <span>Original {hebrew ? "Hebrew" : "Greek"} · word {position}</span>
    <p dir={hebrew ? "rtl" : "ltr"} lang={hebrew ? "he" : "grc"}>
      {start > 0 ? "… " : null}
      {words.slice(start, end).map((word, index) => <span key={start + index}>{index ? " " : ""}{start + index + 1 === position ? <mark>{word}</mark> : word}</span>)}
      {end < words.length ? " …" : null}
    </p>
  </div>;
}

async function readResponse<T>(response: Response): Promise<T> {
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload || typeof payload !== "object" || "error" in payload) {
    throw new Error(typeof payload?.error === "string" ? payload.error : "Unable to load the local lexicon. Please try again.");
  }
  return payload as T;
}

function WordAnalyticsPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const paramsString = searchParams.toString();
  const query = searchParams.get("query") ?? searchParams.get("strong") ?? searchParams.get("lemma") ?? searchParams.get("q") ?? "";
  const legacySource = searchParams.get("sourceTranslation");
  const requestedLanguage = searchParams.get("language") ?? (legacySource === "uhb" ? "hebrew" : legacySource === "ugnt" ? "greek" : "all");
  const language: LexiconLanguage = requestedLanguage === "hebrew" || requestedLanguage === "greek" ? requestedLanguage : "all";
  const [draft, setDraft] = useState(query);
  const [draftLanguage, setDraftLanguage] = useState<LexiconLanguage>(language);
  const [data, setData] = useState<WordAnalyticsPayload | null>(null);
  const [matches, setMatches] = useState<LexiconSearchPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  function navigate(changes: Record<string, string | number>, reset = false) {
    const params = new URLSearchParams(reset ? "" : paramsString);
    for (const [key, value] of Object.entries(changes)) {
      if (value === "") params.delete(key);
      else params.set(key, String(value));
    }
    const href = `/word-analytics?${params}`;
    if (href === `/word-analytics?${paramsString}`) setReloadKey((value) => value + 1);
    else router.push(href as Route, { scroll: false });
  }

  useEffect(() => { setDraft(query); setDraftLanguage(language); }, [query, language]);

  useEffect(() => {
    setData(null); setMatches(null); setError(null);
    const params = new URLSearchParams(paramsString);
    if (!query.trim() && params.get("browse") !== "1") { setLoading(false); return; }
    const controller = new AbortController();
    setLoading(true);
    async function load() {
      try {
        const requestedPage = Number(params.get("page") ?? "1");
        const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
        let resolvedQuery = query.trim();
        // Numbers and original lemmas can open directly. English searches first
        // expose distinct roots rather than silently choosing a definition match.
        if (!/^[GH]\d{1,6}$/i.test(resolvedQuery) && !/[\u0370-\u03ff\u1f00-\u1fff\u0590-\u05ff]/u.test(resolvedQuery)) {
          const search = new URLSearchParams({ mode: "lexicon", q: resolvedQuery, language, page: String(page) });
          const result = await readResponse<LexiconSearchPayload>(await fetch(`/api/word-analytics?${search}`, { signal: controller.signal }));
          if (controller.signal.aborted) return;
          const exact = resolvedQuery ? result.items.find((entry) => entry.translit && normalizeLexiconTransliteration(entry.translit) === normalizeLexiconTransliteration(resolvedQuery)) : null;
          if (page === 1 && (exact || result.total === 1)) resolvedQuery = (exact ?? result.items[0]).strong;
          else { setMatches(result); return; }
        }
        const result = await readResponse<WordAnalyticsPayload>(await fetch("/api/word-analytics", {
          method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal,
          body: JSON.stringify({ query: resolvedQuery, sourceTranslation: language === "all" ? undefined : language === "hebrew" ? "uhb" : "ugnt", book: params.get("book") ?? "all", page, pageSize: 25 })
        }));
        if (!controller.signal.aborted) setData(result);
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Unable to load the lexicon.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [paramsString, query, language, reloadKey]);

  function studyPage(page: number, book = data?.occurrences.book ?? "all") {
    if (data) navigate({ query: data.query.resolvedStrong, language, book, page }, true);
  }

  const totalOccurrences = data?.bookStats.reduce((sum, item) => sum + item.count, 0) ?? 0;
  const largestBook = data ? Math.max(1, ...data.bookStats.map((item) => item.count)) : 1;
  const hebrew = data?.query.sourceTranslation === "uhb";

  return <section className="grid lexiconWorkspace" aria-busy={loading}>
    <article className="card lexiconWelcome">
      <p className="readerEyebrow">Follow a word back to Scripture</p>
      <h1>Strong&apos;s Lexicon &amp; Concordance</h1>
      <p className="muted">Discover a word&apos;s meaning, then read it in context. Start in English or explore the original Hebrew and Greek. No AI quota is used.</p>
      <form className="lexiconSearchForm" onSubmit={(event) => {
        event.preventDefault(); navigate({ query: draft.trim(), language: draftLanguage, browse: draft.trim() ? "" : "1" }, true);
      }}>
        <label htmlFor="lexicon-query">Strong&apos;s number, original word, transliteration, or English meaning</label>
        <div className="lexiconSearchRow">
          <input id="lexicon-query" type="search" maxLength={120} value={loading ? query : draft} readOnly={loading} onChange={(event) => setDraft(event.target.value)} placeholder="H2617, ἀγάπη, chesed, shepherd, mercy…" />
          <button type="submit" disabled={loading}>{draft.trim() ? "Search" : "Browse lexicon"}</button>
        </div>
        <fieldset className="lexiconLanguages">
          <legend>Language</legend>
          {([["all", "All"], ["hebrew", "Hebrew OT"], ["greek", "Greek NT"]] as const).map(([value, label]) => <label key={value}>
            <input type="radio" name="lexicon-language" value={value} checked={draftLanguage === value} onChange={() => setDraftLanguage(value)} />{label}
          </label>)}
        </fieldset>
      </form>
      <p className="muted">New to word study? A Strong&apos;s number identifies a dictionary entry. A word&apos;s meaning in a verse depends on its context.</p>
      <div className="lexiconStarters" aria-label="Suggested word studies">
        {STARTERS.map(([strong, description]) => <Link key={strong} href={`/word-analytics?strong=${strong}`}><strong>{strong}</strong> ({description})</Link>)}
      </div>
    </article>

    <div role="status" aria-live="polite">{loading ? (query ? `Loading lexicon for “${query}”…` : "Loading the local lexicon and Scripture…") : data ? `${data.query.resolvedStrong}: ${totalOccurrences} word occurrences.` : matches ? `${matches.total} lexicon matches.` : null}</div>
    {error ? <div className="card" role="alert"><p>{error}</p><button type="button" onClick={() => setReloadKey((value) => value + 1)}>Try again</button></div> : null}

    {matches ? <article className="card" aria-labelledby="lexicon-matches">
      <h2 id="lexicon-matches">Lexicon Matches</h2>
      <p className="muted">{matches.total} entries{matches.query ? ` for “${matches.query}”` : " in the local lexicon"}. Choose a root to read its concordance.</p>
      {!matches.items.length ? <p>No entries found. Try a Strong&apos;s number, a shorter English term, or another language.</p> : <ul className="lexiconMatchList">
        {matches.items.map((entry) => <li key={entry.strong}><Link href={`/word-analytics?query=${entry.strong}&language=${entry.language}`} className="lexiconMatch">
          <strong>{entry.strong}</strong><span className="lexiconMatchWord"><bdi dir={entry.language === "hebrew" ? "rtl" : "ltr"} lang={entry.language === "hebrew" ? "he" : "grc"}>{entry.lemma}</bdi> <span>{entry.translit}</span></span>
          <span className="lexiconMatchDefinition">{(entry.kjvDef ?? entry.strongsDef ?? "Definition unavailable").slice(0, 190)}</span>
        </Link></li>)}
      </ul>}
      <Pager label="Lexicon match pages" page={matches.page} totalPages={matches.totalPages} loading={loading} onPage={(page) => navigate({ page })} />
    </article> : null}

    {data ? <>
      <article className="card lexiconStudyCard" aria-labelledby="word-study-heading">
        <p className="readerEyebrow">Word study · {hebrew ? "Hebrew Old Testament" : "Greek New Testament"}</p>
        <h2 id="word-study-heading"><span>{data.query.resolvedStrong}</span> <bdi className="lexiconLemma" dir={hebrew ? "rtl" : "ltr"} lang={hebrew ? "he" : "grc"}>{data.lexicon.lemma}</bdi></h2>
        <dl className="lexiconDetails">
          <div><dt>Transliteration</dt><dd>{data.lexicon.translit ?? "Not recorded"}</dd></div>
          <div><dt>Pronunciation</dt><dd>{data.lexicon.pronunciation ?? "Not recorded"}</dd></div>
          <div className="lexiconDetailFull"><dt>Strong&apos;s Definition</dt><dd>{data.lexicon.strongsDef ?? "Not recorded"}</dd></div>
          <div className="lexiconDetailFull"><dt>KJV Translation Glosses</dt><dd>{data.lexicon.kjvDef ?? "Not recorded"}</dd></div>
          <div className="lexiconDetailFull"><dt>Derivation / Root Etymology</dt><dd>{splitDerivationReferences(data.lexicon.derivation ?? "Not recorded").map((segment, index) => segment.href ? <Link key={index} href={segment.href as Route}>{segment.text}</Link> : <span key={index}>{segment.text}</span>)}</dd></div>
        </dl>
        <p className="muted">Dictionary glosses describe a range of uses; they are not interchangeable in every passage. Read the surrounding chapter and bring your questions to prayer and study with your church.</p>
      </article>

      <div className="lexiconStudyLayout">
        <aside className="grid lexiconSidebar">
          <section className="card" aria-labelledby="distribution-heading">
            <h2 id="distribution-heading">Distribution by Book</h2>
            <p className="muted">Counts refer to word occurrences, including repeated uses in a verse.</p>
            <button type="button" className="lexiconBookFilter" aria-pressed={!data.occurrences.book} disabled={loading} onClick={() => studyPage(1, "all")}><span>All books</span><strong>{totalOccurrences}</strong></button>
            <div className="lexiconBookList">{data.bookStats.map((item) => <button type="button" className="lexiconBookFilter" key={item.book} disabled={loading} aria-pressed={data.occurrences.book === item.book} onClick={() => studyPage(1, item.book)}>
              <span>{item.book}</span><strong>{item.count}</strong><span className="lexiconBookBar" aria-hidden="true" style={{ width: `${item.count / largestBook * 100}%` }} />
            </button>)}</div>
          </section>
          <section className="card" aria-labelledby="morphology-heading">
            <h2 id="morphology-heading">Morphology / Form Breakdown</h2>
            <p className="muted">Parts of speech in the imported original text, across all books.</p>
            <div className="lexiconMorphology">{data.morphologyStats.map((item) => <span key={item.label}>{item.label} · {item.count}</span>)}</div>
            {!data.morphologyStats.length ? <p className="muted">No grammatical forms are available.</p> : null}
          </section>
        </aside>

        <article className="card lexiconOccurrences" aria-labelledby="occurrences-heading">
          <h2 id="occurrences-heading">Scripture Occurrences{data.occurrences.book ? ` in ${data.occurrences.book}` : ""}</h2>
          <p className="muted">{data.occurrences.total} word occurrences · English text: World English Bible (WEB), public domain.</p>
          <div className="lexiconOccurrenceList">{data.occurrences.items.map((item) => <section className="lexiconOccurrence" key={`${item.reference}-${item.position}`} aria-label={`${item.reference}, word ${item.position}`}>
            <h3>{item.reference}</h3>
            <p className="scriptureText lexiconEnglish" lang="en">{item.englishText ?? "WEB text is not available locally for this verse. Open the chapter to read it in context."}</p>
            {item.previewWords.length ? <OriginalSnippet words={item.previewWords} position={item.position} hebrew={hebrew} /> : <p className="muted">Original-language snippet unavailable.</p>}
            <nav className="scriptureActions" aria-label={`Study ${item.reference}`}>
              {item.readHref ? <Link href={item.readHref as Route}>Read chapter</Link> : null}
              <Link href={item.compareHref as Route}>Compare</Link><Link href={item.wordLensHref as Route}>Interlinear</Link><Link href={item.studyHref as Route}>Study</Link>
            </nav>
          </section>)}</div>
          {!data.occurrences.items.length ? <p>No occurrences on this page in the imported text. {data.occurrences.page > 1 ? <button type="button" className="linkButton" onClick={() => studyPage(1)}>Return to page 1</button> : "You can still follow the derivation links to related entries."}</p> : null}
          <Pager label="Scripture occurrence pages" page={data.occurrences.page} totalPages={Math.ceil(data.occurrences.total / data.occurrences.pageSize)} loading={loading} onPage={(page) => studyPage(page)} />
        </article>
      </div>
    </> : null}
  </section>;
}

export default function WordAnalyticsPage() {
  return <Suspense fallback={<p role="status">Loading Lexicon &amp; Concordance…</p>}><WordAnalyticsPageContent /></Suspense>;
}
