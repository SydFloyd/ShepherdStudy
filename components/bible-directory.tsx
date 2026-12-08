"use client";

import Link from "next/link";
import { useState } from "react";

import { ScriptureEntry } from "@/components/scripture-entry";
import { BIBLE_BOOKS } from "@/lib/bible-books";

export function BibleDirectory({ initialTranslation }: { initialTranslation: string }) {
  const [translation, setTranslation] = useState(initialTranslation);

  return (
    <div className="grid bibleDirectory">
      <section className="card scriptureWelcome">
        <p className="readerEyebrow">The Bible</p>
        <h1>Read Scripture</h1>
        <p className="muted">Take your time with the text. Choose a passage, or browse a book below.</p>
        <ScriptureEntry translation={translation} onTranslationChange={setTranslation} />
      </section>
      {(["ot", "nt"] as const).map((testament) => (
        <section key={testament} className="card" aria-labelledby={`testament-${testament}`}>
          <div className="testamentHeading">
            <h2 id={`testament-${testament}`}>{testament === "ot" ? "Old Testament" : "New Testament"}</h2>
            <span className="muted">{testament === "ot" ? "39" : "27"} books</span>
          </div>
          <div className="bibleBookGrid">
            {BIBLE_BOOKS.filter((book) => book.testament === testament).map((book) => (
              <details className="bibleBook" key={book.slug}>
                <summary>{book.name}<span className="muted">{book.chapters} {book.chapters === 1 ? "chapter" : "chapters"}</span></summary>
                <nav className="bibleChapterGrid" aria-label={`${book.name} chapters`}>
                  {Array.from({ length: book.chapters }, (_, index) => index + 1).map((chapter) => (
                    <Link key={chapter} prefetch={false} href={`/passage/${book.slug}/${chapter}?${new URLSearchParams({ translation })}`}
                      aria-label={`${book.name} ${chapter}`}>{chapter}</Link>
                  ))}
                </nav>
              </details>
            ))}
          </div>
        </section>
      ))}
      <p className="readerConcordanceLink"><Link href={`/word-analytics?${new URLSearchParams({ translation })}`}>Explore Strong’s Word Concordance →</Link></p>
    </div>
  );
}
