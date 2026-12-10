"use client";

import type { Route } from "next";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { useReadingBookmarks } from "@/hooks/use-reading-state";
import { isEditableTarget } from "@/lib/keyboard-navigation";
import { buildQuickJumpActions, clearRecentJumps, loadRecentJumps, rememberJump, type QuickJumpAction } from "@/lib/quick-jump";
import { readingLocationHref } from "@/lib/reading-bookmarks";

const QuickJumpContext = createContext({ isOpen: false, open: () => {} });
export function useQuickJump() { return useContext(QuickJumpContext); }

export function QuickJumpPalette({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [recent, setRecent] = useState<QuickJumpAction[]>([]);
  const bookmarks = useReadingBookmarks();
  const [activeIndex, setActiveIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const id = useId();
  const open = useCallback(() => {
    setQuery("");
    setActiveIndex(0);
    setRecent(loadRecentJumps());
    setIsOpen(true);
  }, []);
  const close = useCallback(() => setIsOpen(false), []);
  const context = useMemo(() => ({ isOpen, open }), [isOpen, open]);
  const suggestions = buildQuickJumpActions(query);
  const bookmarkActions: QuickJumpAction[] = isOpen && !query.trim() ? bookmarks.slice(0, 3).map((bookmark) => ({
    id: bookmark.reference, label: bookmark.reference, href: readingLocationHref(bookmark)
  })) : [];
  const otherActions = query.trim() ? suggestions : recent;
  const actions = [...bookmarkActions, ...otherActions];
  const selectedIndex = actions.length ? Math.min(activeIndex, actions.length - 1) : -1;

  useEffect(() => {
    function onShortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.repeat) return;
      const command = (event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "k";
      const slash = event.key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey && !isEditableTarget(event.target);
      if (!command && !slash) return;
      event.preventDefault();
      if (isOpen) { if (command) close(); }
      else open();
    }
    document.addEventListener("keydown", onShortcut);
    return () => document.removeEventListener("keydown", onShortcut);
  }, [isOpen, open, close]);

  useEffect(() => {
    if (!isOpen) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const shell = document.querySelector<HTMLElement>(".shell");
    const wasInert = shell?.inert ?? false;
    if (shell) shell.inert = true;
    document.documentElement.classList.add("quickJumpOpen");
    input.current?.focus();
    function containFocus(event: FocusEvent) {
      if (event.target instanceof Node && !dialog.current?.contains(event.target)) input.current?.focus();
    }
    document.addEventListener("focusin", containFocus);
    return () => {
      document.removeEventListener("focusin", containFocus);
      if (shell) shell.inert = wasInert;
      document.documentElement.classList.remove("quickJumpOpen");
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, [isOpen]);

  useEffect(() => {
    if (isOpen && selectedIndex >= 0) document.getElementById(`${id}-option-${selectedIndex}`)?.scrollIntoView({ block: "nearest" });
  }, [isOpen, selectedIndex, id]);

  function choose(action: QuickJumpAction) {
    if (!bookmarkActions.includes(action)) setRecent(rememberJump(action));
    close();
    router.push(action.href as Route);
  }

  function renderAction(action: QuickJumpAction, index: number) {
    return <li key={`${action.id}-${index}`} id={`${id}-option-${index}`}
      role="option" aria-selected={selectedIndex === index} onPointerMove={() => setActiveIndex(index)}>
      <Link href={action.href as Route} prefetch={false} tabIndex={-1} onClick={(event) => {
        event.preventDefault(); choose(action);
      }}>{action.label}</Link>
    </li>;
  }

  return <QuickJumpContext.Provider value={context}>
    {children}
    {isOpen ? createPortal(<div className="quickJumpBackdrop" onClick={(event) => {
      if (event.target === event.currentTarget) close();
    }}>
      <div ref={dialog} className="quickJumpDialog" role="dialog" aria-modal="true" aria-label="Quick jump"
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); }
          else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (!actions.length) return;
            setActiveIndex((selectedIndex + (event.key === "ArrowDown" ? 1 : actions.length - 1)) % actions.length);
            input.current?.focus();
          } else if (event.key === "Enter" && event.target === input.current && selectedIndex >= 0 && actions[selectedIndex]) {
            event.preventDefault(); choose(actions[selectedIndex]);
          } else if (event.key === "Tab") {
            const focusable = dialog.current?.querySelectorAll<HTMLElement>('input, button, a[href]:not([tabindex="-1"])');
            const first = focusable?.[0];
            const last = focusable?.[focusable.length - 1];
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
          }
        }}>
        <div className="quickJumpHeader"><h2>Search or jump</h2><button type="button" className="secondary" onClick={close}>Close</button></div>
        <label className="srOnly" htmlFor={`${id}-input`}>Passage, book, word, or Strong&apos;s code</label>
        <input ref={input} id={`${id}-input`} type="text" role="combobox" autoComplete="off" maxLength={160}
          placeholder="Passage, book, word, or Strong’s code" value={query} aria-autocomplete="list" aria-expanded={actions.length > 0}
          aria-controls={actions.length > 0 ? `${id}-results` : undefined}
          aria-activedescendant={selectedIndex >= 0 ? `${id}-option-${selectedIndex}` : undefined} onChange={(event) => {
            setQuery(event.target.value); setActiveIndex(0);
          }} />
        {query.trim() || recent.length ? <div className="quickJumpResultsHeader">
          <span>{query.trim() ? "Jump to" : "Recent jumps"}</span>
          {!query.trim() && recent.length ? <button type="button" className="linkButton" onClick={() => {
            clearRecentJumps(); setRecent([]); setActiveIndex(0); input.current?.focus();
          }}>Clear recent jumps</button> : null}
        </div> : null}
        {actions.length ? <ul id={`${id}-results`} className="quickJumpResults" role="listbox" aria-label="Jump destinations">
          {bookmarkActions.length ? <li role="presentation" className="quickJumpBookmarkGroup">
            <span id={`${id}-bookmarks`} className="muted">Bookmarks</span>
            <ul role="group" aria-labelledby={`${id}-bookmarks`}>
              {bookmarkActions.map(renderAction)}
            </ul>
          </li> : null}
          {otherActions.map((action, index) => renderAction(action, index + bookmarkActions.length))}
        </ul> : <p className="muted quickJumpEmpty">
          Try a passage (<code>John 3:16</code>), book (<code>Psalm</code>), word (<code>shepherd</code>), or Strong&apos;s code (<code>G26</code>).
        </p>}
        <p className="muted quickJumpHint">↑ ↓ choose · Enter open · Esc close. Recent jumps stay in this browser.</p>
      </div>
    </div>, document.body) : null}
  </QuickJumpContext.Provider>;
}
