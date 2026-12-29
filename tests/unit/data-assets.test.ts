import { readFileSync } from "node:fs";

import { ensureCrossReferencesLoaded, getVerseCrossReferences } from "@/lib/cross-references";
import { databaseRequest } from "@/lib/db-request";
import { ensureKnowledgeTreeLoaded, getKnowledgeTreeRoots } from "@/lib/knowledge-tree";
import { ensureSemanticNeighborsLoaded, getVerseSemanticProfile } from "@/lib/semantic-neighbors";

it("retries failed assets and shares the decoded indexes across concurrent Worker requests", async () => {
  const fetch = vi.fn(async (input: Request | string) => {
    const url = new URL(input instanceof Request ? input.url : input);
    expect(url.origin).toBe("https://assets.local");
    expect(url.pathname).toMatch(/^\/_shepherd-data\//);
    return new Response(readFileSync(url.pathname.replace("/_shepherd-data/", "data/")));
  });
  const run = (load: () => Promise<void>) => databaseRequest.run({ prisma: null, assets: { fetch } }, load);
  fetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await expect(run(ensureKnowledgeTreeLoaded)).rejects.toThrow("503");
  fetch.mockClear();

  await Promise.all([
    run(ensureKnowledgeTreeLoaded),
    run(ensureSemanticNeighborsLoaded),
    run(ensureSemanticNeighborsLoaded),
    run(ensureCrossReferencesLoaded),
    run(ensureCrossReferencesLoaded)
  ]);
  await run(ensureSemanticNeighborsLoaded);
  await run(ensureCrossReferencesLoaded);
  expect(fetch).toHaveBeenCalledTimes(6);
  expect(getKnowledgeTreeRoots()).toHaveLength(14);
  expect(getVerseSemanticProfile("John 3:16")?.neighbors).toHaveLength(10);
  expect(getVerseCrossReferences("John", 3, 16)?.items[0].reference).toBe("Romans 5:8");
});
