import "server-only";

import path from "node:path";

import { resolveExactBibleBook } from "@/lib/bible";
import { BIBLE_BOOKS } from "@/lib/bible-books";
import { CROSS_REFERENCE_ATTRIBUTION } from "@/lib/cross-references-contract";
import type {
  CrossReference, CrossReferenceMeta, CrossReferencePreviewTranslation, CrossReferenceResult
} from "@/lib/cross-references-contract";
import { dataLoader, localFileSystem, readAssetBuffer, readAssetJson } from "@/lib/data-assets";
import { canonicalKey, ensureSemanticVerseIndexLoaded, getSemanticVerseIndex } from "@/lib/semantic-neighbors";

const HEADER_SIZE = 16;
const OFFSET_SIZE = 4;
const EDGE_SIZE = 6;
const COMPARE_TRANSLATIONS = { web: "web,kjv,asv", kjv: "kjv,web,asv", asv: "asv,web,kjv" } as const;

let cached: { buffer: Buffer; meta: CrossReferenceMeta; edgeStart: number } | undefined;
let nextVerse: Uint16Array | undefined;

export const ensureCrossReferencesLoaded = dataLoader(
  () => !!cached,
  load,
  async (assets) => {
    const [buffer, meta] = await Promise.all([
      readAssetBuffer(assets, "crossrefs/crossrefs.bin"),
      readAssetJson<CrossReferenceMeta>(assets, "crossrefs/meta.json"),
      ensureSemanticVerseIndexLoaded()
    ]);
    indexCrossReferences(buffer, meta);
  }
);

function load() {
  if (cached) return cached;
  const { readFileSync } = localFileSystem();
  const buffer = readFileSync(path.join(process.cwd(), "data/crossrefs/crossrefs.bin"));
  const meta = JSON.parse(readFileSync(path.join(process.cwd(), "data/crossrefs/meta.json"), "utf8")) as CrossReferenceMeta;
  return indexCrossReferences(buffer, meta);
}

function indexCrossReferences(buffer: Buffer, meta: CrossReferenceMeta) {
  const { meta: verseMeta } = getSemanticVerseIndex();
  const edgeStart = HEADER_SIZE + (verseMeta.verseCount + 1) * OFFSET_SIZE;
  if (buffer.length < edgeStart || buffer.toString("ascii", 0, 4) !== "SSXR" ||
      buffer.readUInt16LE(4) !== 1 || buffer.readUInt16LE(6) !== verseMeta.verseCount ||
      buffer.readUInt32LE(8) !== meta.edgeCount || buffer.readUInt16LE(12) !== meta.maxPerVerse ||
      buffer.readUInt16LE(14) !== 0 || buffer.readUInt32LE(HEADER_SIZE) !== 0 ||
      buffer.readUInt32LE(edgeStart - OFFSET_SIZE) !== meta.edgeCount ||
      buffer.length !== edgeStart + meta.edgeCount * EDGE_SIZE ||
      meta.schemaVersion !== 1 || meta.verseCount !== verseMeta.verseCount ||
      meta.license !== CROSS_REFERENCE_ATTRIBUTION.license || meta.maxPerVerse < 1) {
    throw new Error("Invalid cross-reference assets.");
  }
  return cached = { buffer, meta, edgeStart };
}

export function getCrossReferenceMeta(): Readonly<CrossReferenceMeta> {
  return load().meta;
}

export function getVerseCrossReferences(
  book: string, chapter: number, verse: number, limit = 12,
  previewTranslation: CrossReferencePreviewTranslation = "web"
): CrossReferenceResult | null {
  const canonicalBook = resolveExactBibleBook(book);
  if (!canonicalBook || !Number.isInteger(chapter) || chapter < 1 || !Number.isInteger(verse) || verse < 1) return null;
  const { meta: verses, byReference } = getSemanticVerseIndex();
  const index = byReference.get(canonicalKey(canonicalBook, chapter, verse));
  if (index === undefined) return null;

  const { buffer, meta, edgeStart } = load();
  const offset = HEADER_SIZE + index * OFFSET_SIZE;
  const first = buffer.readUInt32LE(offset);
  const total = buffer.readUInt32LE(offset + OFFSET_SIZE) - first;
  const count = Math.min(total, meta.maxPerVerse, Number.isFinite(limit) ? Math.max(1, Math.floor(limit)) : 12);
  const items = new Array<CrossReference>(count);
  const translation = `translation=${previewTranslation}`;
  const editions = encodeURIComponent(COMPARE_TRANSLATIONS[previewTranslation]);
  for (let position = 0; position < count; position += 1) {
    const edge = edgeStart + (first + position) * EDGE_SIZE;
    const start = buffer.readUInt16LE(edge);
    const end = buffer.readUInt16LE(edge + 2);
    const [bookIndex, chapterStart, verseStart] = verses.verses[start];
    const [, chapterEnd, verseEnd] = verses.verses[end];
    const target = BIBLE_BOOKS[bookIndex];
    const startReference = `${target.name} ${chapterStart}:${verseStart}`;
    const reference = start === end ? startReference : chapterStart === chapterEnd
      ? `${startReference}-${verseEnd}` : `${startReference}-${chapterEnd}:${verseEnd}`;
    // The reader, Compare, and Study accept ranges within a single chapter.
    const actionRef = encodeURIComponent(chapterStart === chapterEnd ? reference : startReference);
    const item: CrossReference = {
      reference, book: target.name, chapter: chapterStart, verseStart, verseEnd, votes: buffer.readUInt16LE(edge + 4),
      chapterPath: `/passage/${target.slug}/${chapterStart}?ref=${actionRef}&${translation}`,
      compareHref: `/compare?ref=${actionRef}&translations=${editions}`,
      wordLensHref: `/word-lens?ref=${encodeURIComponent(startReference)}&${translation}&mode=lexical`,
      studyHref: `/study?ref=${actionRef}&${translation}`
    };
    if (chapterEnd !== chapterStart) item.chapterEnd = chapterEnd;
    items[position] = item;
  }
  return { reference: `${canonicalBook} ${chapter}:${verse}`, total, items };
}

export function getCrossReferencePreviewVerses({ book, chapter, chapterEnd = chapter, verseStart, verseEnd }: CrossReference) {
  const verses = [{ book, chapter, verse: verseStart }];
  if (chapter === chapterEnd && verseStart === verseEnd) return { verses, truncated: false };

  const { meta, byReference } = getSemanticVerseIndex();
  const start = byReference.get(canonicalKey(book, chapter, verseStart))!;
  const end = byReference.get(canonicalKey(book, chapterEnd, verseEnd))!;

  if (!nextVerse) {
    // The binary uses shared OSIS indices, which are not in Bible reading order.
    const order = meta.verses.map((_, index) => index).sort((a, b) => {
      const left = meta.verses[a], right = meta.verses[b];
      return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
    });
    nextVerse = new Uint16Array(meta.verseCount);
    for (let position = 1; position < order.length; position += 1) {
      nextVerse[order[position - 1]] = order[position];
    }
  }
  let index = start;
  while (index !== end && verses.length < 3) {
    index = nextVerse[index];
    const [, chapter, verse] = meta.verses[index];
    verses.push({ book, chapter, verse });
  }
  return { verses, truncated: index !== end };
}
