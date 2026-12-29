import { NextResponse } from "next/server";
import { z } from "zod";

import {
  ensureKnowledgeTreeLoaded,
  getKnowledgeTreeMeta,
  getKnowledgeTreeNode,
  getKnowledgeTreeRoots,
  searchKnowledgeTree
} from "@/lib/knowledge-tree";
import { ensureSemanticNeighborsLoaded, getKnowledgeTreeMapData } from "@/lib/semantic-neighbors";

const querySchema = z.object({
  q: z.string().trim().min(1).max(160).optional(),
  node: z.string().regex(/^r\d{2}(?:-m\d{2}(?:-l\d{2})?)?$/).optional(),
  map: z.literal("1").optional()
}).refine((input) => [input.q, input.node, input.map].filter(Boolean).length <= 1, "Choose a node, search query, or map.");

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const parsed = querySchema.safeParse({ q: params.get("q") ?? undefined, node: params.get("node") ?? undefined, map: params.get("map") ?? undefined });
  if (!parsed.success || ["q", "node", "map"].some((key) => params.getAll(key).length > 1)) {
    return NextResponse.json({ error: "Invalid knowledge tree query. Use a node ID, a search of 1–160 characters, or map=1." }, { status: 400 });
  }
  await ensureKnowledgeTreeLoaded();
  const meta = getKnowledgeTreeMeta();
  if (parsed.data.map) {
    await ensureSemanticNeighborsLoaded();
    return NextResponse.json({ meta, ...getKnowledgeTreeMapData() });
  }
  if (parsed.data.node) {
    const detail = getKnowledgeTreeNode(parsed.data.node);
    if (!detail) return NextResponse.json({ error: "Neighborhood not found." }, { status: 404 });
    return NextResponse.json({ meta, ...detail });
  }
  if (parsed.data.q) {
    return NextResponse.json({ meta, query: parsed.data.q, matches: searchKnowledgeTree(parsed.data.q) }, {
      // Topical queries can contain private questions; do not cache them in shared caches.
      headers: { "Cache-Control": "no-store" }
    });
  }
  return NextResponse.json({ meta, roots: getKnowledgeTreeRoots() });
}
