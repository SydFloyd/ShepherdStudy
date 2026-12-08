"use client";

import type { Route } from "next";
import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState } from "react";

import { useQuickJump } from "@/components/quick-jump-palette";
import { splitDerivationReferences } from "@/lib/lexicon-utils";
import type { WordAnalyticsPayload } from "@/lib/word-analytics";

const peekCache = new Map<string, WordAnalyticsPayload>();

export function useLexiconPeek() {
  const panelId = useId();
  const [peek, setPeek] = useState<{ strong: string; trigger: HTMLButtonElement } | null>(null);
  const reset = useCallback(() => setPeek(null), []);

  function close() {
    setPeek(null);
    peek?.trigger.focus();
  }

  function triggerProps(strong: string, id: string) {
    const expanded = peek?.trigger.id === id;
    return {
      id,
      "aria-label": `Peek at ${strong}`,
      "aria-expanded": expanded,
      "aria-controls": expanded ? panelId : undefined,
      onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
        if (expanded) close();
        else setPeek({ strong, trigger: event.currentTarget });
      }
    };
  }

  return { peek, panelId, close, reset, triggerProps };
}

type PeekProps = { strong: string; id: string; onClose: () => void };

export function LexiconPeek(props: PeekProps) {
  return <LexiconPeekEntry key={props.strong} {...props} />;
}

function LexiconPeekEntry({ strong, id, onClose }: PeekProps) {
  const [activeStrong, setActiveStrong] = useState(strong.trim().toUpperCase());
  const [result, setResult] = useState<{ strong: string; data: WordAnalyticsPayload | null } | null>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const { isOpen: quickJumpOpen } = useQuickJump();
  const data = peekCache.get(activeStrong) ?? (result?.strong === activeStrong ? result.data : null);
  const strongCode = data?.query.resolvedStrong ?? activeStrong;

  useEffect(() => {
    closeButton.current?.focus();
  }, []);

  useEffect(() => {
    function onEscape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || quickJumpOpen || document.querySelector(".displayMenuPopover")) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }
    document.addEventListener("keydown", onEscape, true);
    return () => document.removeEventListener("keydown", onEscape, true);
  }, [onClose, quickJumpOpen]);

  useEffect(() => {
    if (peekCache.has(activeStrong)) return;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/word-analytics", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query: activeStrong, page: 1, pageSize: 10 }),
          signal: controller.signal
        });
        if (!response.ok) throw new Error("Lexicon entry unavailable");
        const payload: WordAnalyticsPayload = await response.json();
        if (controller.signal.aborted) return;
        peekCache.set(activeStrong, payload);
        peekCache.set(payload.query.resolvedStrong, payload);
        setResult({ strong: activeStrong, data: payload });
      } catch {
        if (!controller.signal.aborted) setResult({ strong: activeStrong, data: null });
      }
    }
    void load();
    return () => controller.abort();
  }, [activeStrong]);

  const bookStats = data?.bookStats ?? [];
  const topBooks = [...bookStats].sort((a, b) => b.count - a.count || a.bookOrder - b.bookOrder).slice(0, 5);
  // The endpoint pages occurrences within one book by default. Book stats cover the full corpus.
  const total = bookStats.reduce((sum, book) => sum + book.count, 0);
  const hebrew = strongCode.startsWith("H");

  return <section id={id} className="lexiconPeek" aria-labelledby={`${id}-heading`} dir="ltr">
    <header className="lexiconPeekHeader">
      <h3 id={`${id}-heading`}>Strong’s {strongCode}</h3>
      <button type="button" className="secondary" ref={closeButton} onClick={onClose}>Close peek</button>
    </header>
    {data ? <>
      <p className="lexiconPeekLemma scriptureText" dir={hebrew ? "rtl" : "ltr"} lang={hebrew ? "he" : "grc"}>
        {data.lexicon.lemma || data.query.resolvedLemma || "—"}
      </p>
      <dl className="lexiconPeekDetails">
        <div><dt>Transliteration</dt><dd>{data.lexicon.translit ?? "Not recorded"}</dd></div>
        <div><dt>Pronunciation</dt><dd>{data.lexicon.pronunciation ?? "Not recorded"}</dd></div>
        <div><dt>Strong’s definition</dt><dd>{data.lexicon.strongsDef ?? "Not recorded"}</dd></div>
        <div><dt>KJV glosses</dt><dd>{data.lexicon.kjvDef ?? "Not recorded"}</dd></div>
        <div><dt>Derivation</dt><dd>
          {splitDerivationReferences(data.lexicon.derivation || "Not recorded").map(({ href, text }, index) => {
            if (!href) return text;
            const nextStrong = new URLSearchParams(href.split("?")[1]).get("strong");
            return <Link key={index} href={href as Route} prefetch={false} onNavigate={(event) => {
              event.preventDefault();
              if (!nextStrong || nextStrong === activeStrong) return;
              closeButton.current?.focus({ preventScroll: true });
              setResult(null);
              setActiveStrong(nextStrong);
            }}>{text}</Link>;
          })}
        </dd></div>
      </dl>
      <p><strong>{total.toLocaleString("en-US")}</strong> {total === 1 ? "occurrence" : "occurrences"}</p>
      {topBooks.length ? <ul className="lexiconPeekBooks" aria-label="Top books by occurrence">
        {topBooks.map((book) => <li key={book.book}>{book.book} · {book.count.toLocaleString("en-US")}</li>)}
      </ul> : null}
    </> : <p role="status" className="muted">
      {result?.strong === activeStrong ? "Unable to load this lexicon entry." : "Loading lexicon entry…"}
    </p>}
    <Link prefetch={false} href={`/word-analytics?strong=${encodeURIComponent(strongCode)}`}>Open full concordance →</Link>
  </section>;
}
