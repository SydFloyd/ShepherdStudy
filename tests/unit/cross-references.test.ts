import { readFileSync } from "node:fs";

import { getCrossReferenceMeta, getVerseCrossReferences } from "@/lib/cross-references";
import { getSemanticVerseIndex } from "@/lib/semantic-neighbors";

describe("bundled classic cross-references", () => {
  it("indexes every shared verse with valid, unique, ranked edge records", () => {
    const meta = getCrossReferenceMeta();
    const binary = readFileSync("data/crossrefs/crossrefs.bin");
    const { meta: { verses } } = getSemanticVerseIndex();
    const edgeStart = 16 + (meta.verseCount + 1) * 4;
    expect(meta).toEqual({
      schemaVersion: 1, source: "OpenBible.info (Treasury of Scripture Knowledge)",
      license: "CC-BY", sourceDate: "2026-12-07", verseCount: 31_098,
      coveredVerseCount: 29_317, edgeCount: 307_732, maxPerVerse: 20
    });
    expect(binary.toString("ascii", 0, 4)).toBe("SSXR");
    expect(binary.readUInt16LE(4)).toBe(1);
    expect(binary.readUInt16LE(6)).toBe(meta.verseCount);
    expect(binary.readUInt32LE(8)).toBe(meta.edgeCount);
    expect(binary.readUInt16LE(12)).toBe(20);
    expect(binary.readUInt16LE(14)).toBe(0);
    expect(binary.readUInt32LE(16)).toBe(0);
    expect(binary.readUInt32LE(edgeStart - 4)).toBe(meta.edgeCount);
    expect(binary.length).toBe(edgeStart + meta.edgeCount * 6);

    let covered = 0;
    for (let index = 0; index < verses.length; index += 1) {
      const first = binary.readUInt32LE(16 + index * 4);
      const end = binary.readUInt32LE(20 + index * 4);
      if (end < first || end > meta.edgeCount || end - first > meta.maxPerVerse) throw new Error(`Invalid slice for verse ${index}`);
      if (end > first) covered += 1;
      const seen = new Set<number>();
      let previousVotes = Infinity;
      let previousPair = -1;
      for (let edge = first; edge < end; edge += 1) {
        const offset = edgeStart + edge * 6;
        const start = binary.readUInt16LE(offset);
        const finish = binary.readUInt16LE(offset + 2);
        const votes = binary.readUInt16LE(offset + 4);
        const pair = start * meta.verseCount + finish;
        if (!verses[start] || !verses[finish] || seen.has(pair) || votes === 0 ||
            votes > previousVotes || (votes === previousVotes && pair <= previousPair)) {
          throw new Error(`Invalid rank or entry at edge ${edge}`);
        }
        const [book, chapter, verse] = verses[start];
        const [endBook, endChapter, endVerse] = verses[finish];
        if (book !== endBook || chapter > endChapter || (chapter === endChapter && verse > endVerse)) {
          throw new Error(`Invalid range at edge ${edge}`);
        }
        previousVotes = votes;
        previousPair = pair;
        seen.add(pair);
      }
    }
    expect(covered).toBe(meta.coveredVerseCount);
  });

  it.each([
    ["Genesis", 1, 1, "John 1:1-3", 390],
    ["John", 3, 16, "Romans 5:8", 1003],
    ["1 Corinthians", 10, 13, "2 Peter 2:9", 175]
  ] as const)("reads the ranked slice for %s %i:%i", (book, chapter, verse, first, votes) => {
    const result = getVerseCrossReferences(book, chapter, verse)!;
    expect(result.reference).toBe(`${book} ${chapter}:${verse}`);
    expect(result.total).toBe(20);
    expect(result.items).toHaveLength(12);
    expect(result.items[0]).toMatchObject({ reference: first, votes });
    const rank = result.items.map((item) => item.votes);
    expect(rank).toEqual([...rank].sort((a, b) => b - a));
    expect(getVerseCrossReferences(book, chapter, verse, 1)?.items).toEqual(result.items.slice(0, 1));
  });

  it("formats single verses, same-chapter ranges, and cross-chapter ranges with valid study links", () => {
    const single = getVerseCrossReferences("Genesis", 1, 1)?.items.find((item) => item.reference === "Isaiah 42:5");
    expect(single).toMatchObject({ chapter: 42, verseStart: 5, verseEnd: 5 });
    const range = getVerseCrossReferences("1 Cor", 1, 24)?.items.find((item) => item.reference === "Proverbs 8:22-30");
    expect(range).toMatchObject({
      book: "Proverbs", chapter: 8, verseStart: 22, verseEnd: 30,
      chapterPath: "/passage/proverbs/8?ref=Proverbs%208%3A22-30&translation=web"
    });
    expect(new URL(range!.wordLensHref, "http://localhost").searchParams.get("ref")).toBe("Proverbs 8:22");
    const crossChapter = getVerseCrossReferences("1 Chronicles", 1, 1)?.items.find((item) => item.reference === "Genesis 4:25-5:32");
    expect(crossChapter).toMatchObject({
      book: "Genesis", chapter: 4, chapterEnd: 5, verseStart: 25, verseEnd: 32,
      chapterPath: "/passage/genesis/4?ref=Genesis%204%3A25&translation=web"
    });
  });

  it("distinguishes an empty canonical slice from missing or invalid verses", () => {
    expect(getVerseCrossReferences("Genesis", 1, 8)).toEqual({ reference: "Genesis 1:8", total: 0, items: [] });
    expect(getVerseCrossReferences("Unknown", 1, 1)).toBeNull();
    expect(getVerseCrossReferences("Jhnn", 3, 16)).toBeNull();
    expect(getVerseCrossReferences("John", 3, 0)).toBeNull();
    expect(getVerseCrossReferences("John", 99, 1)).toBeNull();
    expect(getVerseCrossReferences("Acts", 8, 37)).toBeNull();
  });
});
