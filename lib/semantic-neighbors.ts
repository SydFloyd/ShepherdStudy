import "server-only";

import path from "node:path";

import { BIBLE_BOOKS, getBibleBook } from "@/lib/bible-books";
import { dataLoader, localFileSystem, readAssetBuffer, readAssetJson } from "@/lib/data-assets";
import { ensureKnowledgeTreeLoaded, getKnowledgeTreeNode, getKnowledgeTreeRoots } from "@/lib/knowledge-tree";
import type { KnowledgeTreeDetail, KnowledgeTreeSummary } from "@/lib/knowledge-tree-contract";
import { SEMANTIC_DISCOVERY_NOTE } from "@/lib/semantic-contract";
import type { KnowledgeTreeMapData, LeafMemberReferences, SemanticReference, VerseSemanticProfile } from "@/lib/semantic-contract";
import { parseScriptureReference } from "@/lib/scripture";

type VerseMeta = {
  schemaVersion: number; modelId: string; verseCount: number; k: number;
  books: string[]; leafIds: string[]; verses: Array<[number, number, number]>;
};
type Coordinates = { schemaVersion: number; modelId: string; projection: KnowledgeTreeMapData["projection"]; nodes: Array<{ id: string; x: number; y: number }> };
const HEADER_SIZE = 16;
const RECORD_SIZE = 42;
const ROOT_COLORS = ["#93633c", "#82703a", "#697e3b", "#397c62", "#357e80", "#416f9b", "#5968a0", "#806399", "#a55d88", "#ad5a61", "#b96c43", "#887d47", "#557667", "#7e6362"];

export function canonicalKey(book: string, chapter: number, verse: number): string {
  return `${book.trim().toLowerCase()}|${chapter}|${verse}`;
}

let verseIndex: { meta: VerseMeta; byReference: ReadonlyMap<string, number> } | undefined;

export const ensureSemanticVerseIndexLoaded = dataLoader(
  () => !!verseIndex,
  getSemanticVerseIndex,
  async (assets) => {
    indexVerses(await readAssetJson<VerseMeta>(assets, "semantic/verse-meta.json"));
  }
);

export function getSemanticVerseIndex() {
  if (verseIndex) return verseIndex;
  const { readFileSync } = localFileSystem();
  const meta = JSON.parse(readFileSync(path.join(process.cwd(), "data/semantic/verse-meta.json"), "utf8")) as VerseMeta;
  return indexVerses(meta);
}

function indexVerses(meta: VerseMeta) {
  if (meta.schemaVersion !== 1 || meta.verseCount !== 31_098 || meta.verses.length !== meta.verseCount ||
      JSON.stringify(meta.books) !== JSON.stringify(BIBLE_BOOKS.map((book) => book.name))) {
    throw new Error("Invalid semantic verse metadata.");
  }
  const byReference = new Map<string, number>();
  meta.verses.forEach(([bookIndex, chapter, verse], index) => {
    const book = meta.books[bookIndex];
    if (!book || !Number.isInteger(chapter) || chapter < 1 || !Number.isInteger(verse) || verse < 1) {
      throw new Error("Invalid semantic verse metadata.");
    }
    byReference.set(canonicalKey(book, chapter, verse), index);
  });
  if (byReference.size !== meta.verseCount) throw new Error("Duplicate semantic verse metadata.");
  return verseIndex = { meta, byReference };
}

let cached: {
  buffer: Buffer; meta: VerseMeta; byReference: ReadonlyMap<string, number>; members: Map<string, number[]>;
  paths: Map<string, VerseSemanticProfile["neighborhoodPath"]>; map: KnowledgeTreeMapData;
} | undefined;

export const ensureSemanticNeighborsLoaded = dataLoader(
  () => !!cached,
  load,
  async (assets) => {
    const [buffer, coordinates] = await Promise.all([
      readAssetBuffer(assets, "semantic/neighbors.bin"),
      readAssetJson<Coordinates>(assets, "semantic/tree-coords.json"),
      ensureSemanticVerseIndexLoaded(),
      ensureKnowledgeTreeLoaded()
    ]);
    indexNeighbors(buffer, coordinates);
  }
);

function load() {
  if (cached) return cached;
  const { readFileSync } = localFileSystem();
  const buffer = readFileSync(path.join(process.cwd(), "data/semantic/neighbors.bin"));
  const coordinates = JSON.parse(readFileSync(path.join(process.cwd(), "data/semantic/tree-coords.json"), "utf8")) as Coordinates;
  return indexNeighbors(buffer, coordinates);
}

function indexNeighbors(buffer: Buffer, coordinates: Coordinates) {
  const { meta, byReference } = getSemanticVerseIndex();
  if (buffer.toString("ascii", 0, 4) !== "SSNB" || buffer.readUInt16LE(4) !== 1 || buffer.readUInt16LE(6) !== 10 ||
      buffer.readUInt32LE(8) !== 31_098 || buffer.readUInt32LE(12) !== 0 || buffer.length !== HEADER_SIZE + 31_098 * RECORD_SIZE ||
      meta.modelId !== "gemma2" || meta.k !== 10 || meta.leafIds.length !== 279 || new Set(meta.leafIds).size !== 279 ||
      coordinates.schemaVersion !== 1 || coordinates.modelId !== "gemma2" || coordinates.nodes.length !== 363) {
    throw new Error("Invalid semantic discovery assets.");
  }
  const members = new Map(meta.leafIds.map((id) => [id, [] as number[]]));
  for (let index = 0; index < meta.verseCount; index += 1) {
    const leafId = meta.leafIds[buffer.readUInt16LE(HEADER_SIZE + index * RECORD_SIZE)];
    if (!leafId) throw new Error("Invalid semantic verse metadata.");
    members.get(leafId)!.push(index);
  }
  // The source rows are lexicographic OSIS order; browse in canonical reading order.
  for (const indices of members.values()) indices.sort((a, b) => {
    const left = meta.verses[a], right = meta.verses[b];
    return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
  });
  const details = new Map<string, KnowledgeTreeDetail>();
  function visit(node: KnowledgeTreeSummary) {
    const detail = getKnowledgeTreeNode(node.id)!;
    details.set(node.id, detail);
    detail.children.forEach(visit);
  }
  const roots = getKnowledgeTreeRoots();
  roots.forEach(visit);
  const paths = new Map<string, VerseSemanticProfile["neighborhoodPath"]>();
  for (const leafId of meta.leafIds) {
    const detail = details.get(leafId);
    if (!detail || detail.node.level !== 3 || detail.ancestors.length !== 2 || members.get(leafId)!.length !== detail.node.verse_count) throw new Error("Semantic membership and tree disagree.");
    const leafSummary = details.get(detail.node.parent_id!)!.children.find((child) => child.id === leafId)!;
    paths.set(leafId, [detail.ancestors[0], detail.ancestors[1], leafSummary]);
  }
  const groups = roots.map((root, index) => ({ id: root.id, label: root.label, color: ROOT_COLORS[index] }));
  const groupsById = new Map(groups.map((group) => [group.id, group]));
  if (new Set(coordinates.nodes.map((node) => node.id)).size !== details.size) throw new Error("Invalid map coverage.");
  const map: KnowledgeTreeMapData = {
    projection: coordinates.projection, disclaimer: SEMANTIC_DISCOVERY_NOTE, roots: groups,
    nodes: coordinates.nodes.map((coordinate) => {
      const detail = details.get(coordinate.id);
      if (!detail || !Number.isFinite(coordinate.x) || !Number.isFinite(coordinate.y) || Math.abs(coordinate.x) > 1 || Math.abs(coordinate.y) > 1) throw new Error("Invalid map coordinates.");
      const rootId = detail.ancestors[0]?.id ?? detail.node.id;
      return { ...coordinate, label: detail.node.label, level: detail.node.level, parentId: detail.node.parent_id,
        rootId, color: groupsById.get(rootId)!.color, verseCount: detail.node.verse_count };
    }),
    bridges: [...details.values()].flatMap(({ node }) => node.related_ids.map((related) => ({ source: node.id, target: related.id, score: related.score })))
  };
  cached = { buffer, meta, byReference, members, paths, map };
  return cached;
}

function referenceAt(index: number, meta: VerseMeta): SemanticReference {
  const [bookIndex, chapter, verse] = meta.verses[index];
  const book = meta.books[bookIndex];
  return { reference: `${book} ${chapter}:${verse}`, book, chapter, verse };
}

function bounded(value: number, fallback: number, max: number): number {
  return Number.isFinite(value) ? Math.max(1, Math.min(max, Math.floor(value))) : fallback;
}

export function getVerseSemanticProfile(referenceOrParts: { book: string; chapter: number; verse: number } | string, limit = 10): VerseSemanticProfile | null {
  const parsed = typeof referenceOrParts === "string" ? parseScriptureReference(referenceOrParts) : null;
  const parts = typeof referenceOrParts === "string"
    ? parsed && parsed.verseStart && (!parsed.verseEnd || parsed.verseEnd === parsed.verseStart)
      ? { book: parsed.book, chapter: parsed.chapter, verse: parsed.verseStart } : null
    : referenceOrParts;
  if (!parts) return null;
  const book = getBibleBook(parts.book);
  if (!book) return null;
  const { buffer, meta, byReference, paths } = load();
  const index = byReference.get(canonicalKey(book.name, parts.chapter, parts.verse));
  if (index === undefined) return null;
  const offset = HEADER_SIZE + index * RECORD_SIZE;
  const leafId = meta.leafIds[buffer.readUInt16LE(offset)];
  return { ...referenceAt(index, meta), leafId, neighborhoodPath: paths.get(leafId)!,
    neighbors: Array.from({ length: bounded(limit, 10, 10) }, (_, position) => {
      const entryOffset = offset + 2 + position * 4;
      const target = buffer.readUInt16LE(entryOffset);
      const targetLeaf = meta.leafIds[buffer.readUInt16LE(HEADER_SIZE + target * RECORD_SIZE)];
      return { ...referenceAt(target, meta), score: buffer.readInt16LE(entryOffset + 2) / 32767,
        leafId: targetLeaf, leafLabel: paths.get(targetLeaf)![2].label };
    }) };
}

export function getLeafMemberReferences(leafId: string, page = 1, pageSize = 25): LeafMemberReferences | null {
  const { members, meta } = load();
  const indices = members.get(leafId);
  if (!indices) return null;
  pageSize = bounded(pageSize, 25, 25);
  const totalPages = Math.ceil(indices.length / pageSize);
  page = bounded(page, 1, totalPages);
  return { leafId, total: indices.length, page, pageSize, totalPages,
    verses: indices.slice((page - 1) * pageSize, page * pageSize).map((index) => referenceAt(index, meta)) };
}

export function getKnowledgeTreeMapData(): KnowledgeTreeMapData {
  return load().map;
}
