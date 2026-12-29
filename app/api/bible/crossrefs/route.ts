import { NextResponse } from "next/server";
import { z } from "zod";

import { bibleTranslationIdSchema, getLocalBibleVersion, resolveExactBibleBook, toBibleSourceInfo } from "@/lib/bible";
import { ensureCrossReferencesLoaded, getCrossReferencePreviewVerses, getVerseCrossReferences } from "@/lib/cross-references";
import { CROSS_REFERENCE_ATTRIBUTION } from "@/lib/cross-references-contract";
import type { CrossReferencesResponse } from "@/lib/cross-references-contract";
import { prisma } from "@/lib/prisma";
import { parseScriptureReference } from "@/lib/scripture";
import { canonicalKey } from "@/lib/semantic-neighbors";

const querySchema = z.object({
  ref: z.string().trim().min(1).max(100).transform((value, context) => {
    const parsed = parseScriptureReference(value);
    if (parsed?.verseStart && parsed.verseEnd === undefined && resolveExactBibleBook(parsed.book)) {
      return { book: parsed.book, chapter: parsed.chapter, verse: parsed.verseStart };
    }
    context.addIssue({ code: z.ZodIssueCode.custom, message: "Use a single verse reference." });
    return z.NEVER;
  }),
  translation: bibleTranslationIdSchema.default("web"),
  limit: z.string().regex(/^(?:[1-9]|1[0-9]|20)$/).default("12").transform(Number)
}).strict();

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const parsed = querySchema.safeParse(Object.fromEntries(params));
  if (!parsed.success || [...params.keys()].some((key) => params.getAll(key).length !== 1)) {
    return NextResponse.json({ error: "Invalid cross-reference query. Use a single verse, a Bible translation ID, and a limit of 1–20." }, { status: 400 });
  }

  const { ref, translation, limit } = parsed.data;
  const previewTranslation = translation === "kjv" || translation === "asv" ? translation : "web";
  await ensureCrossReferencesLoaded();
  const result = getVerseCrossReferences(ref.book, ref.chapter, ref.verse, limit, previewTranslation);
  if (!result) {
    return NextResponse.json({ error: "Verse is not indexed for cross-references." }, { status: 404 });
  }

  try {
    const previews = result.items.map(getCrossReferencePreviewVerses);
    const targets = new Map(previews.flatMap(({ verses }) => verses.map((verse) => [
      canonicalKey(verse.book, verse.chapter, verse.verse), verse
    ] as const)));
    // Read only public-domain editions from local storage, including for ESV and DBS requests.
    const rows = targets.size ? await prisma.bibleVerse.findMany({
      where: { translation: previewTranslation, OR: [...targets.values()] },
      select: { book: true, chapter: true, verse: true, text: true }
    }) : [];
    const textByReference = new Map(rows.map(({ book, chapter, verse, text }) => [
      canonicalKey(book, chapter, verse), text.trim()
    ]));
    const payload: CrossReferencesResponse = {
      ...result,
      previewTranslation,
      previewSource: toBibleSourceInfo(getLocalBibleVersion(previewTranslation)!),
      previewNotice: translation === previewTranslation ? null : "Previews use the local public-domain WEB edition.",
      attribution: CROSS_REFERENCE_ATTRIBUTION,
      items: result.items.map((item, index) => {
        const { verses, truncated } = previews[index];
        const text = verses.map(({ book, chapter, verse }) => textByReference.get(canonicalKey(book, chapter, verse)))
          .filter(Boolean).join(" ");
        return { ...item, text: text ? text + (truncated ? " …" : "") : null };
      })
    };
    return NextResponse.json(payload, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Local Scripture previews are temporarily unavailable. Please try again." }, { status: 503 });
  }
}
