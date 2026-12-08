"use client";

import type { Route } from "next";
import Link from "next/link";
import { useEffect, useState } from "react";

import { ScriptureAttribution } from "@/components/scripture-attribution";
import { SEMANTIC_DISCOVERY_NOTE } from "@/lib/semantic-contract";
import type { LeafVersesResponse, RelatedVersesResponse, SemanticPreview } from "@/lib/semantic-contract";

export function usePreviews<T>(url: string, enabled = true) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setData(null);
    async function load() {
      try {
        const response = await fetch(url, { signal: controller.signal, cache: "no-store" });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error ?? "Unable to load Scripture previews.");
        if (!controller.signal.aborted) setData(payload as T);
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Unable to load Scripture previews.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [url, enabled, retry]);
  return { data, error, loading, retry: () => setRetry((value) => value + 1) };
}

function PreviewVerse({ verse }: { verse: SemanticPreview & { score?: number } }) {
  return <article className="semanticPreview">
    <h4><Link href={verse.chapterPath as Route} prefetch={false}>{verse.reference}</Link>
      {verse.score !== undefined ? <small className="semanticScore" title="Cosine similarity in the original 768-dimensional embedding space">Cosine {verse.score.toFixed(3)}</small> : null}
    </h4>
    {verse.text ? <p className="scriptureText" lang="en">{verse.text}</p> : <p className="muted">This verse has no local preview in this edition. Open the chapter to read in context.</p>}
    <div className="scriptureActions" aria-label={`Study actions for ${verse.reference}`}>
      <Link href={verse.chapterPath as Route} prefetch={false}>Read</Link>
      <Link href={verse.compareHref as Route} prefetch={false}>Compare</Link>
      <Link href={verse.wordLensHref as Route} prefetch={false}>Interlinear</Link>
      <Link href={verse.studyHref as Route} prefetch={false}>Study</Link>
    </div>
  </article>;
}

export function RelatedVersePreviews({ reference, translation }: { reference: string; translation: string }) {
  const { data, error, loading, retry } = usePreviews<RelatedVersesResponse>(`/api/bible/related?${new URLSearchParams({ ref: reference, translation })}`);
  return <div className="relatedVerses">
    <p className="muted semanticAidNote">{SEMANTIC_DISCOVERY_NOTE}</p>
    <p className="muted">Read each passage in context. Bring questions to prayer and your local church.</p>
    {loading ? <p role="status">Finding related verses…</p> : null}
    {error ? <div role="alert"><p>{error}</p><button type="button" onClick={retry}>Try again</button></div> : null}
    {data ? <>
      <nav className="exploreBreadcrumb" aria-label="Verse Knowledge Tree breadcrumb"><ol>
        {data.neighborhoodPath.map((node) => <li key={node.id}><Link href={`/explore?node=${node.id}` as Route} prefetch={false}>{node.label}</Link></li>)}
      </ol></nav>
      <h3>Top {data.neighbors.length} Related Verses (Semantic Neighbors)</h3>
      <p className="muted">Previews: {data.previewSource.title}. {data.previewNotice}</p>
      {data.neighbors.map((verse) => <PreviewVerse key={verse.reference} verse={verse} />)}
      <ScriptureAttribution source={data.previewSource} />
    </> : null}
  </div>;
}

export function LeafMemberBrowser({ leafId, total }: { leafId: string; total: number }) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(1);
  const { data, error, loading, retry } = usePreviews<LeafVersesResponse>(`/api/bible/related?${new URLSearchParams({ leaf: leafId, page: String(page), pageSize: "25", translation: "web" })}`, open);
  return <details className="leafMemberBrowser" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary>Browse all {total.toLocaleString("en-US")} verses</summary>
    {open ? <>
      <p className="muted">Every member of this measured cluster, in Bible book order. Read the surrounding chapter for context.</p>
      {loading ? <p role="status">Loading member verses…</p> : null}
      {error ? <div role="alert"><p>{error}</p><button type="button" onClick={retry}>Try again</button></div> : null}
      {data ? <>
        <p role="status" aria-live="polite">Page {data.page} of {data.totalPages} · {data.total.toLocaleString("en-US")} verses · {data.previewTranslation.toUpperCase()}</p>
        {data.verses.map((verse) => <PreviewVerse key={verse.reference} verse={verse} />)}
        <ScriptureAttribution source={data.previewSource} />
        <nav className="semanticPagination" aria-label="Leaf member pages">
          <button type="button" disabled={data.page <= 1} onClick={() => setPage(data.page - 1)}>Previous</button>
          <span>Page {data.page} / {data.totalPages}</span>
          <button type="button" disabled={data.page >= data.totalPages} onClick={() => setPage(data.page + 1)}>Next</button>
        </nav>
      </> : null}
    </> : null}
  </details>;
}
