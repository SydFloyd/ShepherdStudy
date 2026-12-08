"use client";

import Link from "next/link";
import { useState } from "react";

import { ContinueReading } from "@/components/continue-reading";
import { ScriptureEntry } from "@/components/scripture-entry";
import { useReadingBookmarks } from "@/hooks/use-reading-state";
import { BIBLE_BOOKS } from "@/lib/bible-books";
import { clearBookmarks, readingLocationHref, removeBookmark } from "@/lib/reading-bookmarks";

export function BibleDirectory({ initialTranslation }: { initialTranslation: string }) {
  const [translation, setTranslation] = useState(initialTranslation);
  const [bookmarkStatus, setBookmarkStatus] = useState("");
  const bookmarks = useReadingBookmarks();

  return (
    <div className="grid bibleDirectory">
      <section className="card scriptureWelcome">
        <p className="readerEyebrow">The Bible</p>
        <h1>Read Scripture</h1>
        <p className="muted">Take your time with the text. Choose a passage, or browse a book below.</p>
        <ScriptureEntry translation={translation} onTranslationChange={setTranslation} />
        <ContinueReading />
        <p className="muted readerStatus" role="status">{bookmarkStatus}</p>
      </section>
      {bookmarks.length ? <details className="card savedBookmarks">
        <summary>Saved Bookmarks</summary>
        <div className="savedBookmarksHeader">
          <p className="muted">Saved privately on this device.</p>
          <button type="button" className="linkButton" aria-label="Clear all bookmarks" onClick={() => {
            setBookmarkStatus(clearBookmarks() ? "Bookmarks cleared." : "Unable to clear bookmarks in this browser.");
          }}>Clear all</button>
        </div>
        <ul>
          {bookmarks.map((bookmark) => <li key={bookmark.reference}>
            <div>
              <Link prefetch={false} href={readingLocationHref(bookmark)}>{bookmark.reference}</Link>
              {bookmark.excerpt ? <p className="muted" dir="auto">{bookmark.excerpt}</p> : null}
            </div>
            <button type="button" className="linkButton" aria-label={`Remove bookmark for ${bookmark.reference}`} onClick={() => {
              setBookmarkStatus(removeBookmark(bookmark.reference) ? "Bookmark removed." : "Unable to remove this bookmark.");
            }}>Remove</button>
          </li>)}
        </ul>
      </details> : null}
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
      <p className="readerConcordanceLink"><Link href="/word-analytics">Lexicon &amp; Concordance →</Link></p>
    </div>
  );
}
