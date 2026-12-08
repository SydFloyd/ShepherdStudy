"use client";

import type { Route } from "next";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { KnowledgeTreeMap } from "@/components/knowledge-tree-map";
import { LeafMemberBrowser } from "@/components/semantic-verse-previews";

import type {
  KnowledgeTreeDetail,
  KnowledgeTreeMeta,
  KnowledgeTreeResponse,
  KnowledgeTreeSummary
} from "@/lib/knowledge-tree-contract";
import { buildPassagePath } from "@/lib/scripture";

const LEVEL_NAMES = { 1: "Region", 2: "Neighborhood", 3: "Leaf cluster" } as const;
const number = (value: number) => value.toLocaleString("en-US");
const nodeHref = (id: string) => `/explore?${new URLSearchParams({ node: id })}` as Route;

function TestamentBalance({ node }: { node: KnowledgeTreeSummary }) {
  return (
    <div className="exploreBalance" aria-label={`Old Testament: ${number(node.ot_count)} verses. New Testament: ${number(node.nt_count)} verses.`}>
      <div className="exploreBalanceBar" aria-hidden="true">
        <span className="exploreBalanceOt" style={{ width: `${100 * node.ot_count / node.verse_count}%` }} />
        <span className="exploreBalanceNt" style={{ width: `${100 * node.nt_count / node.verse_count}%` }} />
      </div>
      <div className="exploreBalanceLabels" aria-hidden="true"><span>OT {number(node.ot_count)}</span><span>NT {number(node.nt_count)}</span></div>
    </div>
  );
}

function NeighborhoodCard({ node, reasons }: { node: KnowledgeTreeSummary; reasons?: string[] }) {
  return (
    <li>
      <Link href={nodeHref(node.id)} prefetch={false} className="exploreNodeLink">
        <span className="exploreNodeMeta">{LEVEL_NAMES[node.level]} · {number(node.verse_count)} verses</span>
        <strong>{node.label}</strong>
        <span className="muted">{node.keywords.slice(3, 6).join(" · ")}</span>
        <TestamentBalance node={node} />
        {reasons ? <span className="exploreMatchReason">{reasons.join("; ")}</span> : null}
      </Link>
    </li>
  );
}

function NeighborhoodDetail({ detail, meta }: { detail: KnowledgeTreeDetail; meta: KnowledgeTreeMeta }) {
  const { node, relatedNodes } = detail;
  const anchor = node.exemplars[0]?.reference;
  const themeQuery = new URLSearchParams({
    prompt: `Help me study ${node.keywords.slice(0, 3).join(", ")} in Scripture and its context${anchor ? `, beginning with ${anchor}` : ""}. How can I respond in prayer and faithful obedience?`,
    ...(anchor ? { ref: anchor } : {}), translation: "web"
  });
  return (
    <article className="card exploreInspector" aria-labelledby="neighborhood-title">
      <p className="readerEyebrow">{LEVEL_NAMES[node.level]} · {number(node.verse_count)} verses</p>
      <h2 id="neighborhood-title">{node.label}</h2>
      <ul className="exploreKeywords" aria-label="Distinctive statistical keywords">
        {node.keywords.map((keyword) => <li key={keyword}>{keyword}</li>)}
      </ul>
      <TestamentBalance node={node} />
      <p className="exploreTopBooks"><strong>Top books: </strong>{node.top_books.map((book) => `${book.name} (${number(book.count)})`).join(" · ")}</p>
      <Link href={`/study?${themeQuery}` as Route} className="button exploreStudyButton" prefetch={false}>Study this theme</Link>
      <p className="muted exploreAidNote">Statistical labels suggest places to begin reading. Similarity does not establish shared meaning or agreement; AI study suggestions also need to be weighed against Scripture.</p>

      <section className="exploreExemplars" aria-labelledby="exemplar-title">
        <h3 id="exemplar-title">Exemplar Passages</h3>
        <p className="muted">Read these representative verses in their chapters to understand their context.</p>
        {node.exemplars.map((exemplar) => {
          const query = new URLSearchParams({ ref: exemplar.reference, translation: "web" });
          const chapterPath = buildPassagePath(exemplar.reference, "web")!;
          return (
            <article key={exemplar.passage_id} className="explorePassage">
              <h4><Link href={chapterPath as Route} prefetch={false}>{exemplar.reference}</Link> <small>WEB</small></h4>
              <p className="scriptureText" lang="en">{exemplar.text}</p>
              <div className="scriptureActions" aria-label={`Study actions for ${exemplar.reference}`}>
                <Link href={chapterPath as Route} prefetch={false}>Read chapter</Link>
                <Link href={`/compare?${query}` as Route} prefetch={false}>Compare</Link>
                <Link href={`/word-lens?${query}` as Route} prefetch={false}>Interlinear</Link>
                <Link href={`/study?${query}` as Route} prefetch={false}>Study</Link>
              </div>
            </article>
          );
        })}
        <p className="muted exploreSource">{meta.source.title} (WEB) · {meta.source.license} · <a href={meta.source.url} target="_blank" rel="noreferrer">{meta.source.attribution}</a></p>
      </section>

      {node.level === 3 ? <LeafMemberBrowser key={node.id} leafId={node.id} total={node.verse_count} /> : null}

      {relatedNodes.length > 0 ? (
        <section className="exploreBridges" aria-labelledby="bridges-title">
          <h3 id="bridges-title">Related Bridge Neighborhoods</h3>
          <p className="muted">Follow measured similarities sideways across the tree.</p>
          <ul>{relatedNodes.map((related) => (
            <li key={related.id}><Link href={nodeHref(related.id)} prefetch={false}>{related.label} <span aria-hidden="true">→</span></Link></li>
          ))}</ul>
        </section>
      ) : null}
    </article>
  );
}

export function KnowledgeTreeExplorer({ initialData }: {
  initialData: { meta: KnowledgeTreeMeta; roots: KnowledgeTreeSummary[] };
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const query = searchParams.get("q") ?? "";
  const nodeId = searchParams.get("node") ?? "";
  const [draft, setDraft] = useState(query);
  const [data, setData] = useState<KnowledgeTreeResponse | null>(initialData);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [view, setView] = useState<"tree" | "map">(searchParams.get("view") === "map" ? "map" : "tree");
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setDraft(query);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    return () => { if (searchTimer.current) clearTimeout(searchTimer.current); };
  }, [query, nodeId]);

  useEffect(() => {
    setError(null);
    if (!query && !nodeId) { setData(initialData); setLoading(false); return; }
    const controller = new AbortController();
    setLoading(true);
    setData(null);
    const params = new URLSearchParams();
    if (query) params.set("q", query);
    if (nodeId) params.set("node", nodeId);
    async function load() {
      try {
        const response = await fetch(`/api/knowledge-tree?${params}`, { signal: controller.signal, cache: "no-store" });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error ?? "Unable to open the discovery tree.");
        if (!controller.signal.aborted) setData(payload as KnowledgeTreeResponse);
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Unable to open the discovery tree.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [query, nodeId, initialData, retry]);

  const detail = data && "node" in data ? data : null;
  const matches = data && "matches" in data ? data.matches : null;
  const roots = data && "roots" in data ? data.roots : null;
  const meta = initialData.meta;

  function search(value: string) {
    setDraft(value);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => {
      const params = new URLSearchParams();
      if (value.trim()) params.set("q", value.trim());
      router.replace((params.size ? `/explore?${params}` : "/explore") as Route, { scroll: false });
    }, 250);
  }

  return (
    <div className="grid exploreBrowser">
      <div className="exploreFilter">
        <label htmlFor="explore-search">Find a neighborhood</label>
        <input id="explore-search" type="search" maxLength={160} value={draft} placeholder="Filter themes, keywords, or topics…" onChange={(event) => search(event.target.value)} />
        <p className="muted">{number(meta.verseCount)} verses · {meta.counts.roots} regions → {meta.counts.mids} neighborhoods → {meta.counts.leaves} leaf clusters</p>
      </div>
      <div className="exploreViewToggle" role="group" aria-label="Explorer view">
        <button type="button" aria-pressed={view === "tree"} onClick={() => setView("tree")}>Tree</button>
        <button type="button" aria-pressed={view === "map"} onClick={() => setView("map")}>Map</button>
      </div>
      <nav className="exploreBreadcrumb" aria-label="Knowledge tree breadcrumb">
        <ol>
          <li><Link href="/explore" aria-current={!nodeId && !query ? "page" : undefined}>All Regions</Link></li>
          {detail?.ancestors.map((ancestor) => <li key={ancestor.id}><Link href={nodeHref(ancestor.id)} prefetch={false}>{ancestor.label}</Link></li>)}
          {detail ? <li aria-current="page">{detail.node.label}</li> : null}
          {query ? <li aria-current="page">Search: {query}</li> : null}
        </ol>
      </nav>
      <p className="exploreStatus muted" role="status" aria-live="polite">
        {loading ? "Opening neighborhoods…" : matches ? `${matches.length} matching neighborhoods` : ""}
      </p>
      {error ? <div className="card" role="alert"><p>{error}</p><button type="button" onClick={() => setRetry((current) => current + 1)}>Try again</button> <Link href="/explore">All Regions</Link></div> : null}
      <div className={`exploreLayout${view === "map" ? " exploreMapLayout" : ""}`}>
        <div>
          {view === "map" ? <div className="card"><KnowledgeTreeMap selectedId={nodeId} onSelect={(id) => {
            router.push(`/explore?node=${id}&view=map` as Route, { scroll: false });
          }} /></div> : null}
        <section className="card exploreNavigation" aria-labelledby="explore-navigation-title">
          <h2 id="explore-navigation-title">{matches ? "Matching neighborhoods" : roots ? "All Regions" : detail?.children.length ? `Browse ${detail.node.level === 1 ? "neighborhoods" : "leaf clusters"}` : "Leaf cluster"}</h2>
          {roots ? <p className="muted">Choose a region to begin exploring.</p> : null}
          <ul className="exploreNodeList">
            {roots?.map((node) => <NeighborhoodCard key={node.id} node={node} />)}
            {matches?.map((match) => <NeighborhoodCard key={match.id} node={match} reasons={match.matchReasons} />)}
            {detail?.children.map((node) => <NeighborhoodCard key={node.id} node={node} />)}
          </ul>
          {matches?.length === 0 ? <p className="muted">No matching neighborhoods. Try a shorter keyword or a Bible book name.</p> : null}
          {detail?.node.level === 3 ? <><p className="muted">You have reached a leaf of the discovery tree. Read its exemplar passages, follow a bridge, or return to its neighborhood.</p><Link href={nodeHref(detail.node.parent_id!)}>Back to neighborhood →</Link></> : null}
        </section>
        </div>
        {detail ? <NeighborhoodDetail key={detail.node.id} detail={detail} meta={meta} /> : !loading ? <aside className="card exploreIntroduction">
          <p className="readerEyebrow">A starting point for reading</p>
          <h2>Follow the words back to Scripture.</h2>
          <p>Choose a region or search for a topic to find representative passages. Each neighborhood leads to smaller clusters and bridges to nearby themes.</p>
          <p className="muted">{meta.disclaimer}</p>
          <p className="muted">Search matches the tree&apos;s labels, keywords, books, and exemplar passages. It does not run AI or a live embedding model.</p>
        </aside> : null}
      </div>
    </div>
  );
}
