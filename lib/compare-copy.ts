import type { CompareResponse } from "@/lib/verse-compare-contract";

export function formatComparisonForCopy(data: CompareResponse): string {
  const sections = [data.reference];
  const attributions = new Set<string>();

  for (const column of data.columns) {
    if (column.unavailableReason) continue;

    const { translationName, source, verses } = column;
    sections.push([translationName, ...verses.map(({ verse, text }) => `${verse} ${text}`)].join("\n"));

    const edition = source?.provider === "esv" ? `${translationName} (ESV)` : translationName;
    const provider = source?.provider === "dbs" ? "Scripture text provided by the Digital Bible Society." : null;
    attributions.add([edition, provider, source?.copyright].filter(Boolean).join(" — "));
  }

  if (attributions.size) sections.push(["Attributions", ...attributions].join("\n"));
  return sections.join("\n\n");
}
