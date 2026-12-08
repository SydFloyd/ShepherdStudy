"use client";

import { useEffect, useId, useRef, useState } from "react";

import { useReadingPreferences } from "@/components/reading-preferences-provider";
import type { ReadingPreferences } from "@/lib/reading-preferences";

const GROUPS = [
  { key: "theme", label: "Theme", options: [["parchment", "Parchment"], ["dark", "Dark"], ["high-contrast", "High contrast"]] },
  { key: "fontSize", label: "Font Size", options: [["sm", "Small"], ["md", "Medium"], ["lg", "Large"], ["xl", "Extra large"]] },
  { key: "fontFamily", label: "Font Family", options: [["serif", "Serif"], ["sans", "Sans"]] },
  { key: "layout", label: "Layout", options: [["paragraph", "Paragraph"], ["verse-per-line", "Verse per line"]] },
  { key: "verseNumbers", label: "Verse Numbers", options: [["show", "Show"], ["hide", "Hide"]] }
] as const;

export function DisplayPreferencesMenu() {
  const [open, setOpen] = useState(false);
  const { preferences, updatePreferences, resetPreferences } = useReadingPreferences();
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const popover = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    popover.current?.querySelector<HTMLButtonElement>("button")?.focus();
    function onPointerDown(event: PointerEvent) {
      if (event.target instanceof Node && !container.current?.contains(event.target)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  return <div className="displayMenu" ref={container} onBlur={(event) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
  }}>
    <button type="button" className="navDisplayButton" ref={trigger}
      aria-expanded={open} aria-controls={id} aria-haspopup="dialog" onClick={() => setOpen((current) => !current)}>Display</button>
    {open ? <div className="displayMenuPopover" ref={popover} id={id} role="dialog" aria-label="Reading display preferences">
      {GROUPS.map((group) => <fieldset key={group.key}>
        <legend>{group.label}</legend>
        <div className="displayMenuOptions">{group.options.map(([value, label]) => <button key={value} type="button"
          aria-pressed={preferences[group.key] === value}
          onClick={() => updatePreferences({ [group.key]: value } as Partial<ReadingPreferences>)}>{label}</button>)}</div>
      </fieldset>)}
      <button type="button" className="secondary displayReset" onClick={resetPreferences}>Reset defaults</button>
      <p className="muted">Saved only in this browser.</p>
    </div> : null}
  </div>;
}
