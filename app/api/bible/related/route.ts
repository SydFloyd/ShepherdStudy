import { NextResponse } from "next/server";
import { z } from "zod";

import { getLocalBibleVersion, toBibleSourceInfo } from "@/lib/bible";
import { prisma } from "@/lib/prisma";
import { SEMANTIC_DISCOVERY_NOTE } from "@/lib/semantic-contract";
import type { SemanticPreview, SemanticReference } from "@/lib/semantic-contract";
import { canonicalKey, ensureSemanticNeighborsLoaded, getLeafMemberReferences, getVerseSemanticProfile } from "@/lib/semantic-neighbors";
import { buildPassagePath, parseScriptureReference } from "@/lib/scripture";

const querySchema = z.object({
  ref: z.string().trim().min(1).max(100).refine((reference) => {
    const parsed = parseScriptureReference(reference);
    return !!parsed?.verseStart && (!parsed.verseEnd || parsed.verseStart === parsed.verseEnd);
  }, "Use a single verse reference.").optional(),
  leaf: z.string().regex(/^r\d{2}-m\d{2}-l\d{2}$/).optional(),
  translation: z.string().trim().min(1).max(100).default("web"),
  limit: z.coerce.number().int().min(1).max(10).optional(),
  page: z.coerce.number().int().min(1).max(1_000_000).optional(),
  pageSize: z.coerce.number().int().min(1).max(25).optional()
}).strict().refine((input) => Boolean(input.ref) !== Boolean(input.leaf), "Choose a verse or a leaf.")
  .refine((input) => input.ref ? input.page === undefined && input.pageSize === undefined : input.limit === undefined, "Use pagination for leaves and limit for verses.");

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const parsed = querySchema.safeParse(Object.fromEntries(params));
  if (!parsed.success || [...params.keys()].some((key) => params.getAll(key).length !== 1)) {
    return NextResponse.json({ error: "Invalid related verses query. Use a single ref with limit 1–10, or a leaf with page and pageSize 1–25." }, { status: 400 });
  }
  const input = parsed.data;
  const previewTranslation = input.translation === "kjv" || input.translation === "asv" ? input.translation : "web";
  const metadata = {
    previewTranslation,
    previewSource: toBibleSourceInfo(getLocalBibleVersion(previewTranslation)!),
    previewNotice: input.translation !== previewTranslation ? "Previews use the local public-domain WEB edition." : null,
    disclaimer: SEMANTIC_DISCOVERY_NOTE
  };
  await ensureSemanticNeighborsLoaded();
  const profile = input.ref ? getVerseSemanticProfile(input.ref, input.limit) : null;
  const leaf = input.leaf ? getLeafMemberReferences(input.leaf, input.page, input.pageSize) : null;
  if (!profile && !leaf) return NextResponse.json({ error: "Verse or leaf is not indexed for semantic discovery." }, { status: 404 });
  const references: SemanticReference[] = profile ? profile.neighbors : leaf!.verses;
  try {
    // Intentionally bypass providers: exactly one local query, no ESV/DBS calls.
    const rows = await prisma.bibleVerse.findMany({
      where: { translation: previewTranslation, OR: references.map(({ book, chapter, verse }) => ({ book, chapter, verse })) },
      select: { book: true, chapter: true, verse: true, text: true }
    });
    const textByReference = new Map(rows.map((row) => [canonicalKey(row.book, row.chapter, row.verse), row.text]));
    function hydrate<T extends SemanticReference>(reference: T): T & SemanticPreview {
      const query = new URLSearchParams({ ref: reference.reference, translation: previewTranslation });
      return { ...reference, text: textByReference.get(canonicalKey(reference.book, reference.chapter, reference.verse)) ?? null,
        chapterPath: buildPassagePath(reference.reference, previewTranslation)!,
        compareHref: `/compare?${new URLSearchParams({ ref: reference.reference, translations: [previewTranslation, ...["web", "kjv", "asv"].filter((id) => id !== previewTranslation)].join(",") })}`,
        wordLensHref: `/word-lens?${query}`, studyHref: `/study?${query}` };
    }
    const payload = profile ? { ...profile, neighbors: profile.neighbors.map(hydrate) } : { ...leaf, verses: leaf!.verses.map(hydrate) };
    return NextResponse.json({ ...metadata, ...payload }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Local Scripture previews are temporarily unavailable. Please try again." }, { status: 503 });
  }
}
