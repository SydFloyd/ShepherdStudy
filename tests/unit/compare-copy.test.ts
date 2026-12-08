import { resolvedPassage } from "../helpers/scripture-fixtures";

import { formatComparisonForCopy } from "@/lib/compare-copy";
import type { CompareColumn, CompareResponse } from "@/lib/verse-compare-contract";

function column(translation: string, text: string, verse = 16): CompareColumn {
  const { source } = resolvedPassage(translation);
  return { translation, translationName: source.title, source, verses: [{ verse, paragraph: 1, text }] };
}

function comparison(columns: CompareColumn[]): CompareResponse {
  return { reference: "John 3:16–17", columns, left: columns[0], right: columns[1], previousReference: null, nextReference: null };
}

describe("formatComparisonForCopy", () => {
  it("formats verse numbers and full translation names as plain text with attributions", () => {
    const web = column("web", "For God so loved the world.");
    web.verses.push({ verse: 17, paragraph: 1, text: "That the world should be saved through him." });
    const kjv = column("kjv", "For God so loved the world, that he gave.");
    const copy = formatComparisonForCopy(comparison([web, kjv]));
    expect(copy).toBe([
      "John 3:16–17",
      "World English Bible\n16 For God so loved the world.\n17 That the world should be saved through him.",
      "King James Version\n16 For God so loved the world, that he gave.",
      "Attributions\nWorld English Bible — Public Domain\nKing James Version — Public Domain"
    ].join("\n\n"));
  });

  it("deduplicates attribution lines without removing other editions with the same license", () => {
    const web = column("web", "For God so loved the world.");
    const asv = column("asv", "For God so loved the world.");
    const copy = formatComparisonForCopy(comparison([web, asv, web]));
    expect(copy.split("\n\n").at(-1)).toBe("Attributions\nWorld English Bible — Public Domain\nAmerican Standard Version — Public Domain");
  });

  it("includes the supplied ESV notice and DBS attribution and skips a budget-blocked column", () => {
    const esv = column("esv", "For God so loved the world.");
    const nasb = { ...column("dbs:ENGNASB", "For God so loved the world,"), translationName: "New American Standard Bible" };
    const blocked = { ...esv, translationName: "Blocked edition", verses: [{ verse: 16, paragraph: 1, text: "Budget-blocked text" }],
      unavailableReason: "ESV display budget exceeded", source: { ...esv.source!, copyright: "Blocked notice" } };
    const copy = formatComparisonForCopy(comparison([nasb, blocked, esv]));
    expect(copy).toContain("New American Standard Bible\n16 For God so loved the world,");
    expect(copy).toContain("English Standard Version\n16 For God so loved the world.");
    expect(copy).toContain(`English Standard Version (ESV) — ${esv.source!.copyright}`);
    expect(copy).toContain(`New American Standard Bible — Scripture text provided by the Digital Bible Society. — ${nasb.source!.copyright}`);
    expect(copy).not.toMatch(/Blocked edition|Budget-blocked text|Blocked notice|budget exceeded/);
  });
});
