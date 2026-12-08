"use client";

import type { Route } from "next";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { isEditableTarget } from "@/lib/keyboard-navigation";
import { buildQuickJumpActions, clearRecentJumps, loadRecentJumps, rememberJump, type QuickJumpAction } from "@/lib/quick-jump";

const QuickJumpContext = createContext({ isOpen: false, open: () => {} });
export function useQuickJump() { return useContext(QuickJumpContext); }

export function QuickJumpPalette({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [recent, setRecent] = useState<QuickJumpAction[]>([]);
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
  const actions = query.trim() ? suggestions : [...recent, ...suggestions];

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
    if (isOpen) document.getElementById(`${id}-option-${activeIndex}`)?.scrollIntoView({ block: "nearest" });
  }, [isOpen, activeIndex, id]);

  function choose(action: QuickJumpAction) {
    setRecent(rememberJump(action));
    close();
    router.push(action.href as Route);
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
            setActiveIndex((current) => (current + (event.key === "ArrowDown" ? 1 : actions.length - 1)) % actions.length);
            input.current?.focus();
          } else if (event.key === "Enter" && event.target === input.current && actions[activeIndex]) {
            event.preventDefault(); choose(actions[activeIndex]);
          } else if (event.key === "Tab") {
            const focusable = dialog.current?.querySelectorAll<HTMLElement>('input, button, a[href]:not([tabindex="-1"])');
            const first = focusable?.[0];
            const last = focusable?.[focusable.length - 1];
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
          }
        }}>
        <div className="quickJumpHeader"><h2>Quick jump</h2><button type="button" className="secondary" onClick={close}>Close</button></div>
        <label className="srOnly" htmlFor={`${id}-input`}>Passage, book, word, or Strong&apos;s code</label>
        <input ref={input} id={`${id}-input`} type="text" role="combobox" autoComplete="off" maxLength={160}
          placeholder="Passage, book, word, or Strong’s code" value={query} aria-autocomplete="list" aria-expanded="true"
          aria-controls={`${id}-results`} aria-activedescendant={`${id}-option-${activeIndex}`} onChange={(event) => {
            setQuery(event.target.value); setActiveIndex(0);
          }} />
        <div className="quickJumpResultsHeader">
          <span>{query.trim() ? "Jump to" : recent.length ? "Recent jumps & quick links" : "Quick links"}</span>
          {!query.trim() && recent.length ? <button type="button" className="linkButton" onClick={() => {
            clearRecentJumps(); setRecent([]); setActiveIndex(0); input.current?.focus();
          }}>Clear recent jumps</button> : null}
        </div>
        <ul id={`${id}-results`} className="quickJumpResults" role="listbox" aria-label="Jump destinations">
          {actions.map((action, index) => <li key={`${action.id}-${index}`} id={`${id}-option-${index}`}
            role="option" aria-selected={activeIndex === index} onPointerMove={() => setActiveIndex(index)}>
            <Link href={action.href as Route} prefetch={false} tabIndex={-1} onClick={(event) => {
              event.preventDefault(); choose(action);
            }}>{action.label}</Link>
          </li>)}
        </ul>
        <p className="muted quickJumpHint">↑ ↓ choose · Enter open · Esc close. Recent jumps stay in this browser.</p>
      </div>
    </div>, document.body) : null}
  </QuickJumpContext.Provider>;
}
