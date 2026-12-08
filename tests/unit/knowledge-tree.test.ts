import { readFileSync, statSync } from "node:fs";

import { BIBLE_BOOKS } from "@/lib/bible-books";
import {
  getGroundedStudyCandidates,
  getKnowledgeTreeMeta,
  getKnowledgeTreeNode,
  getKnowledgeTreeRoots,
  searchKnowledgeTree
} from "@/lib/knowledge-tree";
import type { KnowledgeTreeNode } from "@/lib/knowledge-tree-contract";
import { studyResponsePayloadSchema } from "@/lib/persistence-schemas";
import { parseScriptureReference } from "@/lib/scripture";

const artifactText = readFileSync("data/knowledge-tree.json", "utf8");
const artifact = JSON.parse(artifactText) as {
  root_ids: string[];
  nodes: KnowledgeTreeNode[];
  verse_count: number;
};

describe("compact Knowledge Tree", () => {
  it("preserves the measured corpus, public-domain provenance, and mission disclaimer under 1 MiB", () => {
    expect(statSync("data/knowledge-tree.json").size).toBeLessThan(1024 * 1024);
    expect(artifactText).not.toContain('"verse_indices"');
    expect(artifact).toMatchObject({ schema_version: 1, model_id: "gemma2", verse_count: 31_098,
      build: { dimensions: 768 }, provenance: { source: { edition: "World English Bible" } } });
    expect(getKnowledgeTreeMeta()).toMatchObject({
      schemaVersion: 1, model: "gemma2", verseCount: 31_098,
      counts: { roots: 14, mids: 70, leaves: 279 },
      disclaimer: expect.stringContaining("not a doctrinal hierarchy or theological authority"),
      source: { translation: "web", license: "Public Domain", attribution: "eBible.org" }
    });
  });

  it("has complete and internally consistent three-level counts and relationships", () => {
    const nodes = new Map(artifact.nodes.map((node) => [node.id, node]));
    expect(nodes.size).toBe(363);
    expect(artifact.root_ids).toEqual(artifact.nodes.filter((node) => node.level === 1).map((node) => node.id));
    for (const level of [1, 2, 3]) {
      expect(artifact.nodes.filter((node) => node.level === level).reduce((sum, node) => sum + node.verse_count, 0)).toBe(31_098);
    }
    for (const node of artifact.nodes) {
      expect(node.id.split("-")).toHaveLength(node.level);
      expect(node.ot_count + node.nt_count).toBe(node.verse_count);
      expect(node.exemplars).toHaveLength(5);
      if (node.level === 3) expect(node.child_ids).toEqual([]);
      else {
        const children = node.child_ids.map((id) => nodes.get(id)!);
        expect(children.every((child) => child.parent_id === node.id && child.level === node.level + 1)).toBe(true);
        for (const field of ["ot_count", "nt_count", "verse_count"] as const) {
          expect(children.reduce((sum, child) => sum + child[field], 0)).toBe(node[field]);
        }
      }
      if (node.parent_id) expect(nodes.get(node.parent_id)?.child_ids).toContain(node.id);
      for (const related of node.related_ids) {
        expect(related.id).not.toBe(node.id);
        expect(nodes.get(related.id)?.level).toBe(node.level);
        expect(related.score).toBeGreaterThanOrEqual(-1);
        expect(related.score).toBeLessThanOrEqual(1);
      }
      for (const exemplar of node.exemplars) {
        const parsed = parseScriptureReference(exemplar.reference)!;
        const book = BIBLE_BOOKS.find((book) => book.name === parsed.book)!;
        expect(book).toBeDefined();
        expect(parsed.chapter).toBeLessThanOrEqual(book.chapters);
        expect(parsed.verseStart).toBeGreaterThan(0);
        expect(exemplar.passage_id.endsWith(`.${parsed.chapter}.${parsed.verseStart}`)).toBe(true);
        expect(exemplar.index).toBeLessThan(artifact.verse_count);
        expect(exemplar.text.trim()).not.toBe("");
      }
    }
  });

  it("lists 14 roots without serializing every descendant or exemplar", () => {
    const roots = getKnowledgeTreeRoots();
    expect(roots.map((root) => root.id)).toEqual(artifact.root_ids);
    expect(roots.every((root) => root.level === 1 && root.parent_id === null)).toBe(true);
    expect(roots.reduce((sum, root) => sum + root.verse_count, 0)).toBe(31_098);
    expect(roots[0]).not.toHaveProperty("exemplars");
    expect(roots[0].top_books[0].name).toBe("1 Chronicles");
  });

  it("resolves root, neighborhood, and leaf breadcrumbs, children, and bridges", () => {
    expect(getKnowledgeTreeNode("r11")?.ancestors).toEqual([]);
    expect(getKnowledgeTreeNode("r11")?.children).toHaveLength(5);
    expect(getKnowledgeTreeNode("r11-m02")?.ancestors.map((node) => node.id)).toEqual(["r11"]);
    const leaf = getKnowledgeTreeNode("r11-m02-l02")!;
    expect(leaf.ancestors.map((node) => node.id)).toEqual(["r11", "r11-m02"]);
    expect(leaf.children).toEqual([]);
    expect(leaf.relatedNodes.map((node) => ({ id: node.id, score: node.score }))).toEqual(leaf.node.related_ids);
    expect(leaf.relatedNodes.every((bridge) => bridge.label && bridge.keywords.length && bridge.level === 3)).toBe(true);
    expect(getKnowledgeTreeNode("r99")).toBeNull();
    expect(getKnowledgeTreeNode("__proto__")).toBeNull();
  });
});

describe("Knowledge Tree keyword search", () => {
  it("favors tight leaf themes over broad root labels", () => {
    const matches = searchKnowledgeTree("faith truth conscience");
    expect(matches[0]).toMatchObject({ id: "r09-m05-l01", level: 3 });
    expect(matches[0].matchReasons).toContain("Exact theme phrase");
    expect(searchKnowledgeTree("prayer")[0].id).toBe("r11-m02-l02");
    expect(matches.every((match, index) => index === 0 || matches[index - 1].score >= match.score)).toBe(true);
  });

  it("matches book names, canonical exemplar references, and exemplar text with reasons", () => {
    expect(searchKnowledgeTree("Chronicles").some((match) => match.matchReasons.some((reason) => reason.startsWith("Top books:")))).toBe(true);
    expect(searchKnowledgeTree("Nehemiah 12:21").some((match) => match.matchReasons.some((reason) => reason.startsWith("Exemplar references:")))).toBe(true);
    const exemplar = getKnowledgeTreeNode("r11-m02-l02")!.node.exemplars[0];
    const matches = searchKnowledgeTree(exemplar.text, 100);
    expect(matches.find((match) => match.id === "r11-m02-l02")?.matchReasons.some((reason) => reason.startsWith("Exemplar text:"))).toBe(true);
  });

  it("normalizes punctuation and casing, bounds limits, and avoids unrelated results", () => {
    expect(searchKnowledgeTree("  PRAYER!  ", 3)).toEqual(searchKnowledgeTree("prayer", 3));
    expect(searchKnowledgeTree("prayer", 2)).toHaveLength(2);
    expect(searchKnowledgeTree("prayer", 0)).toEqual([]);
    expect(searchKnowledgeTree("prayer", -1)).toEqual([]);
    expect(searchKnowledgeTree("prayer", NaN).length).toBeGreaterThan(0);
    for (const query of ["", "  ", "the and please study Scripture", "zzzxqv"]) expect(searchKnowledgeTree(query)).toEqual([]);
  });
});

describe("grounded study candidates", () => {
  it("returns up to three distinct branches and eight unique canonical source exemplars with short snippets", () => {
    const grounded = getGroundedStudyCandidates("How should I pray? prayer mercy");
    expect(grounded.neighborhoods.length).toBeGreaterThan(0);
    expect(grounded.neighborhoods.length).toBeLessThanOrEqual(3);
    expect(grounded.passages.length).toBeGreaterThan(0);
    expect(grounded.passages.length).toBeLessThanOrEqual(8);
    expect(new Set(grounded.passages.map((passage) => passage.reference)).size).toBe(grounded.passages.length);
    for (const passage of grounded.passages) {
      expect(grounded.neighborhoods.map((node) => node.id)).toContain(passage.neighborhoodId);
      const exemplars = getKnowledgeTreeNode(passage.neighborhoodId)!.node.exemplars;
      expect(exemplars.some((exemplar) => exemplar.reference === passage.reference)).toBe(true);
      expect(passage.snippet.length).toBeLessThanOrEqual(220);
      expect(parseScriptureReference(passage.reference)).not.toBeNull();
    }
    for (const node of grounded.neighborhoods) {
      expect(grounded.neighborhoods.some((other) => other.id.startsWith(`${node.id}-`))).toBe(false);
    }
  });

  it("respects smaller budgets, caps larger budgets, and returns no candidates for unmatched prompts", () => {
    const small = getGroundedStudyCandidates("prayer", { maxNeighborhoods: 1, maxPassages: 2 });
    expect(small.neighborhoods).toHaveLength(1);
    expect(small.passages).toHaveLength(2);
    const large = getGroundedStudyCandidates("prayer", { maxNeighborhoods: 99, maxPassages: 99 });
    expect(large.neighborhoods.length).toBeLessThanOrEqual(3);
    expect(large.passages.length).toBeLessThanOrEqual(8);
    expect(getGroundedStudyCandidates("zzzxqv")).toEqual({ neighborhoods: [], passages: [] });
    expect(getGroundedStudyCandidates("prayer", { maxNeighborhoods: 0 })).toEqual({ neighborhoods: [], passages: [] });
    expect(getGroundedStudyCandidates("prayer", { maxPassages: 0 }).passages).toEqual([]);
  });

  it("keeps saved study payloads compatible with old responses and optional neighborhoods", () => {
    const response = { mode: "prompt_only", modeName: "Topical Discovery", assistantBehaviorName: "Topical Scout", answer: "Read prayerfully.", context: "", relevance: "", passage: null, recommendations: [], saved: true };
    expect(studyResponsePayloadSchema.safeParse(response).success).toBe(true);
    const relatedNeighborhoods = getGroundedStudyCandidates("prayer").neighborhoods;
    expect(studyResponsePayloadSchema.parse({ ...response, relatedNeighborhoods }).relatedNeighborhoods).toEqual(relatedNeighborhoods);
    expect(studyResponsePayloadSchema.safeParse({ ...response, relatedNeighborhoods: Array(4).fill(relatedNeighborhoods[0]) }).success).toBe(false);
  });
});
