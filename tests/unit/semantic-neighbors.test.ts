import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

import { BIBLE_BOOKS } from "@/lib/bible-books";
import { getKnowledgeTreeNode } from "@/lib/knowledge-tree";
import { canonicalKey, getKnowledgeTreeMapData, getLeafMemberReferences, getVerseSemanticProfile } from "@/lib/semantic-neighbors";

const directory = path.join(process.cwd(), "data/semantic");
const binary = readFileSync(path.join(directory, "neighbors.bin"));
const meta = JSON.parse(readFileSync(path.join(directory, "verse-meta.json"), "utf8")) as {
  schemaVersion: number; modelId: string; verseCount: number; k: number;
  books: string[]; leafIds: string[]; verses: Array<[number, number, number]>;
};

describe("compact full-corpus semantic discovery", () => {
  it("has the exact SSNB v1 header, 42-byte records, and compact deployment budget", () => {
    expect(binary.toString("ascii", 0, 4)).toBe("SSNB");
    expect([binary.readUInt16LE(4), binary.readUInt16LE(6), binary.readUInt32LE(8), binary.readUInt32LE(12)]).toEqual([1, 10, 31_098, 0]);
    expect(binary.length).toBe(16 + 31_098 * 42);
    expect(readdirSync(directory).sort()).toEqual(["neighbors.bin", "tree-coords.json", "verse-meta.json"]);
    const total = readdirSync(directory).reduce((sum, file) => sum + statSync(path.join(directory, file)).size, 0);
    expect(total).toBeLessThan(2.2 * 1024 * 1024);
    expect(total).toBeGreaterThan(1.5 * 1024 * 1024);
  });

  it("covers all 31,098 distinct references in canonical ShepherdStudy books", () => {
    expect(meta).toMatchObject({ schemaVersion: 1, modelId: "gemma2", verseCount: 31_098, k: 10 });
    expect(meta.books).toEqual(BIBLE_BOOKS.map((book) => book.name));
    expect(meta.verses).toHaveLength(31_098);
    expect(new Set(meta.verses.map(([book, chapter, verse]) => canonicalKey(meta.books[book], chapter, verse))).size).toBe(31_098);
    // Exercise every lookup, not just well-known passages or exemplar coverage.
    for (const [book, chapter, verse] of meta.verses) {
      const profile = getVerseSemanticProfile({ book: meta.books[book], chapter, verse }, 1);
      if (profile?.reference !== `${meta.books[book]} ${chapter}:${verse}`) throw new Error(`Missing indexed verse: ${book}:${chapter}:${verse}`);
    }
  });

  it.each([
    ["John 3:16", "John 3:16", ["John 3:15", "1 John 4:9", "John 3:17"]],
    ["Psalm 23:1", "Psalms 23:1", ["Isaiah 43:11", "Jeremiah 23:4", "Ezekiel 34:8"]],
    ["Rom 8:28", "Romans 8:28", ["1 John 5:2", "1 John 4:7", "1 Corinthians 8:3"]]
  ])("resolves %s with the measured full-dimensional neighbors", (input, canonical, firstThree) => {
    const profile = getVerseSemanticProfile(input)!;
    expect(profile.reference).toBe(canonical);
    expect(profile.neighbors).toHaveLength(10);
    expect(profile.neighbors.slice(0, 3).map((neighbor) => neighbor.reference)).toEqual(firstThree);
    expect(profile.neighborhoodPath.map((node) => node.level)).toEqual([1, 2, 3]);
    expect(profile.neighborhoodPath[2].id).toBe(profile.leafId);
    for (const neighbor of profile.neighbors) expect(neighbor.leafLabel).toBe(getKnowledgeTreeNode(neighbor.leafId)!.node.label);
  });

  it("validates every target, Q15 score ordering, self exclusion, and leaf index", () => {
    for (let index = 0; index < meta.verseCount; index += 1) {
      const offset = 16 + index * 42;
      if (binary.readUInt16LE(offset) >= 279) throw new Error(`Invalid leaf at ${index}`);
      const seen = new Set<number>();
      let previous = 32767;
      for (let position = 0; position < 10; position += 1) {
        const target = binary.readUInt16LE(offset + 2 + position * 4);
        const score = binary.readInt16LE(offset + 4 + position * 4);
        if (target >= meta.verseCount || target === index || seen.has(target) || score > previous || score < -32767) throw new Error(`Invalid neighbor record at ${index}:${position}`);
        seen.add(target);
        previous = score;
      }
    }
  });

  it("paginates the complete disjoint membership of all 279 leaves in Bible reading order", () => {
    const covered = new Set<string>();
    expect(meta.leafIds).toHaveLength(279);
    for (const leafId of meta.leafIds) {
      const first = getLeafMemberReferences(leafId)!;
      expect(first.total).toBe(getKnowledgeTreeNode(leafId)!.node.verse_count);
      const members = Array.from({ length: first.totalPages }, (_, page) => getLeafMemberReferences(leafId, page + 1)!.verses).flat();
      expect(members).toHaveLength(first.total);
      const order = members.map((member) => meta.books.indexOf(member.book) * 1_000_000 + member.chapter * 1000 + member.verse);
      expect(order).toEqual([...order].sort((a, b) => a - b));
      for (const member of members) {
        if (covered.has(member.reference)) throw new Error(`Overlapping leaf: ${member.reference}`);
        covered.add(member.reference);
      }
      expect(getLeafMemberReferences(leafId, 999)!.page).toBe(first.totalPages);
    }
    expect(covered.size).toBe(31_098);
  });

  it("handles missing references and defensive limits without silently substituting Scripture", () => {
    for (const reference of ["Unknown 1:1", "John 99:1", "John 3", "John 3:16-18", "Acts 8:37"]) expect(getVerseSemanticProfile(reference)).toBeNull();
    expect(getVerseSemanticProfile({ book: "john", chapter: 3, verse: 16 }, 3)!.neighbors).toHaveLength(3);
    expect(getVerseSemanticProfile("John 3:16", Infinity)!.neighbors).toHaveLength(10);
    expect(getLeafMemberReferences("r99-m99-l99")).toBeNull();
    expect(getLeafMemberReferences(meta.leafIds[0], -1, 1000)).toMatchObject({ page: 1, pageSize: 25 });
  });

  it("provides finite PCA coordinates, fourteen groups, complete parents, and bridge endpoints", () => {
    const map = getKnowledgeTreeMapData();
    expect(map.nodes).toHaveLength(363);
    expect(map.roots).toHaveLength(14);
    expect(new Set(map.roots.map((root) => root.color)).size).toBe(14);
    expect(map.disclaimer).toContain("not doctrinal authority");
    const ids = new Set(map.nodes.map((node) => node.id));
    for (const node of map.nodes) {
      expect(Number.isFinite(node.x) && Number.isFinite(node.y) && Math.abs(node.x) <= 1 && Math.abs(node.y) <= 1).toBe(true);
      expect(node.verseCount).toBeGreaterThan(0);
      expect(node.parentId === null || ids.has(node.parentId)).toBe(true);
      expect(map.roots.find((root) => root.id === node.rootId)?.color).toBe(node.color);
    }
    expect(map.bridges.length).toBeGreaterThan(363);
    for (const edge of map.bridges) expect(ids.has(edge.source) && ids.has(edge.target) && Number.isFinite(edge.score)).toBe(true);
  });
});
