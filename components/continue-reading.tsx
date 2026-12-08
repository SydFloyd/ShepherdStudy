"use client";

import Link from "next/link";

import { useLastRead } from "@/hooks/use-reading-state";
import { clearLastRead, readingLocationHref } from "@/lib/reading-bookmarks";

export function ContinueReading() {
  const lastRead = useLastRead();
  if (!lastRead) return null;

  return <div className="continueReading">
    <Link href={readingLocationHref(lastRead)} prefetch={false}>
      Continue reading: {lastRead.book} {lastRead.chapter} →
    </Link>
    <button type="button" className="linkButton" aria-label="Clear continue reading" onClick={() => clearLastRead()}>
      Clear
    </button>
  </div>;
}
