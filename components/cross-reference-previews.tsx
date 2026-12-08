"use client";

import type { Route } from "next";
import Link from "next/link";
import { useId, useState } from "react";

import { ScriptureAttribution } from "@/components/scripture-attribution";
import { usePreviews } from "@/components/semantic-verse-previews";
import { CROSS_REFERENCE_ATTRIBUTION } from "@/lib/cross-references-contract";
import type { CrossReferencesResponse } from "@/lib/cross-references-contract";

const INITIAL_LIMIT = 12;
const VISIBLE_COUNT = 8;

export function CrossReferencePreviews({ reference, translation }: { reference: string; translation: string }) {
  const [view, setView] = useState<"initial" | "expanded" | "collapsed">("initial");
  const id = useId();
  const query = new URLSearchParams({ ref: reference, translation });
  const initial = usePreviews<CrossReferencesResponse>(`/api/bible/crossrefs?${query}&limit=${INITIAL_LIMIT}`);
  const total = initial.data?.total ?? 0;
  const all = usePreviews<CrossReferencesResponse>(`/api/bible/crossrefs?${query}&limit=20`, view !== "initial" && total > INITIAL_LIMIT);
  const expanded = view === "expanded";
  const data = expanded ? all.data ?? initial.data : initial.data;
  const attribution = data?.attribution ?? CROSS_REFERENCE_ATTRIBUTION;
  const items = data?.items.slice(0, expanded ? undefined : VISIBLE_COUNT);

  return (
    <section className="crossReferencePreviews" aria-labelledby={`${id}-heading`}>
      <h3 id={`${id}-heading`}>Classic Cross-References</h3>
      <p className="muted crossReferenceCredit">
        <a href={attribution.url}>{attribution.source} ({attribution.license})</a>{" · "}
        <cite>Treasury of Scripture Knowledge</cite>
      </p>
      {!initial.data && !initial.error ? <p role="status">Loading cross-references…</p> : null}
      {initial.error ? <div role="alert">
        <p>{initial.error}</p>
        <button type="button" className="secondary" onClick={initial.retry}>Try again</button>
      </div> : null}
      {data ? <>
        {data.previewNotice ? <p className="muted">{data.previewNotice}</p> : null}
        {total === 0 ? <p className="muted">No ranked cross-references are available for this verse.</p> : null}
        {total > VISIBLE_COUNT ? <div className="crossReferenceControls">
          <button type="button" className="secondary" aria-expanded={expanded} aria-controls={`${id}-results`}
            onClick={() => setView(expanded ? "collapsed" : "expanded")}>
            {expanded ? "Show fewer" : `Show all (${total})`}
          </button>
          {expanded && all.loading ? <span role="status">Loading more cross-references…</span> : null}
          {expanded && all.error ? <div role="alert">
            <p>{all.error}</p>
            <button type="button" className="secondary" onClick={all.retry}>Try again</button>
          </div> : null}
        </div> : null}
        {items?.length ? <ol id={`${id}-results`} className="crossReferenceList" role="list">
          {items.map((item) => <li key={item.reference} className="crossReferencePreview">
            <h4><Link href={item.chapterPath as Route} prefetch={false}>{item.reference}</Link></h4>
            {item.text ? <p className="scriptureText" lang="en">{item.text}</p>
              : <p className="muted">Open the chapter to read this passage.</p>}
            <nav className="scriptureActions" aria-label={`Study actions for ${item.reference}`}>
              <Link href={item.chapterPath as Route} prefetch={false}>Read chapter</Link>
              <Link href={item.compareHref as Route} prefetch={false}>Compare</Link>
              <Link href={item.wordLensHref as Route} prefetch={false}>Interlinear</Link>
              <Link href={item.studyHref as Route} prefetch={false}>Study</Link>
            </nav>
          </li>)}
        </ol> : null}
        {total > 0 ? <ScriptureAttribution source={data.previewSource} /> : null}
      </> : null}
    </section>
  );
}
