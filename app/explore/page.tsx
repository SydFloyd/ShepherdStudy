import type { Metadata } from "next";
import { Suspense } from "react";

import { KnowledgeTreeExplorer } from "@/components/knowledge-tree-explorer";
import { ensureKnowledgeTreeLoaded, getKnowledgeTreeMeta, getKnowledgeTreeRoots } from "@/lib/knowledge-tree";

export const metadata: Metadata = {
  title: "Explore Scripture by Meaning | ShepherdStudy",
  description: "Browse measured semantic neighborhoods and return to Scripture in context. An exploratory discovery aid, not doctrinal authority."
};

export default async function ExplorePage() {
  await ensureKnowledgeTreeLoaded();
  return (
    <section className="grid explorePage">
      <header className="card exploreHeader">
        <p className="readerEyebrow">Knowledge Tree Explorer</p>
        <h1>Explore Scripture by Meaning</h1>
        <p className="muted">Measured semantic neighborhoods from EmbeddingGemma 2 — an exploratory discovery tree, not doctrinal authority.</p>
        <p>Begin with a passage. Read it in context, pray for understanding, and weigh what you discover with Scripture and your local church.</p>
        <p className="muted">Explore all 31,098 indexed verses through the tree, the constellation map, or a leaf cluster’s complete verse list.</p>
      </header>
      <Suspense fallback={<p role="status">Opening the Scripture discovery tree…</p>}>
        <KnowledgeTreeExplorer initialData={{ meta: getKnowledgeTreeMeta(), roots: getKnowledgeTreeRoots() }} />
      </Suspense>
    </section>
  );
}
