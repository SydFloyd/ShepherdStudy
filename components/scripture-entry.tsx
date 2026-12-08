"use client";

import { useId, useState } from "react";
import type { Route } from "next";
import { useRouter } from "next/navigation";

import { TranslationPicker } from "@/components/translation-picker";
import { getScriptureEntryPath } from "@/lib/reader-navigation";

export function ScriptureEntry({ translation, onTranslationChange, allowStudy = false }: {
  translation: string;
  onTranslationChange: (translation: string) => void;
  allowStudy?: boolean;
}) {
  const [input, setInput] = useState("");
  const id = useId();
  const router = useRouter();

  function open(askStudy = false) {
    const path = getScriptureEntryPath(input, translation, allowStudy, askStudy);
    if (path) router.push(path as Route);
  }

  return (
    <form className="scriptureEntry" onSubmit={(event) => { event.preventDefault(); open(); }}>
      <label htmlFor={`${id}-query`}>{allowStudy ? "Read, search, or ask a study question" : "Jump to a passage or search Scripture"}</label>
      <div className="scriptureEntryRow">
        <input id={`${id}-query`} value={input} onChange={(event) => setInput(event.target.value)}
          placeholder={allowStudy ? "John 1, shepherd, G26, or a question…" : "Psalm 23, Rom 8:28, shepherd, or G26…"}
          aria-describedby={`${id}-hint`} required maxLength={2000} />
        <button type="submit">Open</button>
        {allowStudy ? <button className="secondary" type="button" onClick={() => open(true)} disabled={!input.trim()}>Ask study</button> : null}
      </div>
      <p id={`${id}-hint`} className="muted searchHint">
        {allowStudy ? "References open the Bible. Questions open in Study for you to review and submit." : "Enter a Bible reference to read, or a word or Strong’s code to search."}
      </p>
      <TranslationPicker id={`${id}-translation`} label="Bible version" value={translation} onChange={onTranslationChange} />
    </form>
  );
}
