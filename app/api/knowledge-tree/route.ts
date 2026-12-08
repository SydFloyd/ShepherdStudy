import { NextResponse } from "next/server";
import { z } from "zod";

import {
  getKnowledgeTreeMeta,
  getKnowledgeTreeNode,
  getKnowledgeTreeRoots,
  searchKnowledgeTree
} from "@/lib/knowledge-tree";

const querySchema = z.object({
  q: z.string().trim().min(1).max(160).optional(),
  node: z.string().regex(/^r\d{2}(?:-m\d{2}(?:-l\d{2})?)?$/).optional()
}).refine((input) => !(input.q && input.node), "Choose a node or a search query.");

export function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const parsed = querySchema.safeParse({ q: params.get("q") ?? undefined, node: params.get("node") ?? undefined });
  if (!parsed.success || params.getAll("q").length > 1 || params.getAll("node").length > 1) {
    return NextResponse.json({ error: "Invalid knowledge tree query. Use a node ID or a search of 1–160 characters." }, { status: 400 });
  }
  const meta = getKnowledgeTreeMeta();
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
