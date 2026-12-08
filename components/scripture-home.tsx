"use client";

import Link from "next/link";
import type { Route } from "next";
import { useState } from "react";

import { ContinueReading } from "@/components/continue-reading";
import { ScriptureEntry } from "@/components/scripture-entry";
import { getScriptureEntryPath } from "@/lib/reader-navigation";

const WORKFLOWS = [
  { href: "/explore", title: "Explore Scripture by Meaning", description: "Follow semantic neighborhoods back to Scripture. An exploratory aid, not doctrinal authority." },
  { href: "/search", title: "Search & Concordance", description: "Find a word, phrase, or Strong’s entry in Scripture." },
  { href: "/compare", title: "Parallel Compare", description: "Read Bible translations alongside one another." },
  { href: "/word-lens", title: "Dynamic Interlinear", description: "Explore Hebrew and Greek, with clearly labeled AI assistance." },
  { href: "/study", title: "Private AI Study", description: "Bring a question to an assistant. Weigh its suggestions against Scripture." },
  { href: "/memorize", title: "Memorize", description: "Practice recalling Scripture at your own pace." }
];

export function ScriptureHome({ initialTranslation }: { initialTranslation: string }) {
  const [translation, setTranslation] = useState(initialTranslation);
  const query = new URLSearchParams({ translation });
  return (
    <div className="grid scriptureHome">
      <section className="card scriptureWelcome">
        <p className="readerEyebrow">ShepherdStudy</p>
        <h1>Begin with Scripture.</h1>
        <p className="muted">Read slowly. Bring your questions. Make room for prayer and faithful living.</p>
        <ScriptureEntry translation={translation} onTranslationChange={setTranslation} allowStudy />
      </section>
      <section className="card scriptureReadCard" aria-labelledby="home-read">
        <h2 id="home-read"><Link href={`/read?${query}`}>Read Scripture →</Link></h2>
        <p className="muted">Browse all 66 books, or begin with a chapter.</p>
        <ContinueReading />
        <div className="scriptureStartingChapters">
          {["Genesis 1", "Psalm 23", "John 1", "Romans 8"].map((reference) => (
            <Link key={reference} prefetch={false} href={getScriptureEntryPath(reference, translation)! as Route}>{reference}</Link>
          ))}
        </div>
      </section>
      <nav className="scriptureWorkflowGrid" aria-label="Scripture study tools">
        {WORKFLOWS.map((workflow) => (
          <Link className="card scriptureWorkflow" key={workflow.href} href={`${workflow.href}?${query}` as Route} prefetch={false}>
            <h2>{workflow.title}</h2><p className="muted">{workflow.description}</p>
          </Link>
        ))}
      </nav>
      <p className="muted scriptureMissionNote">AI is an assistant, not an authority. Return to the Bible, and bring what you learn into prayer, obedience, and life with your local church.</p>
    </div>
  );
}
