import type { BibleSourceInfo } from "@/lib/bible";
import type { KnowledgeTreeSummary } from "@/lib/knowledge-tree-contract";

export const SEMANTIC_DISCOVERY_NOTE = "Measured EmbeddingGemma 2 semantic similarity — exploratory discovery aid, not doctrinal authority.";

export type SemanticReference = { reference: string; book: string; chapter: number; verse: number };
export type SemanticNeighbor = SemanticReference & { score: number; leafId: string; leafLabel: string };
export type VerseSemanticProfile = SemanticReference & {
  leafId: string;
  neighborhoodPath: [KnowledgeTreeSummary, KnowledgeTreeSummary, KnowledgeTreeSummary];
  neighbors: SemanticNeighbor[];
};
export type LeafMemberReferences = {
  leafId: string; verses: SemanticReference[]; total: number; page: number; pageSize: number; totalPages: number;
};
export type SemanticPreview = SemanticReference & {
  text: string | null; chapterPath: string; compareHref: string; wordLensHref: string; studyHref: string;
};
type PreviewMetadata = {
  previewTranslation: "web" | "kjv" | "asv";
  previewSource: BibleSourceInfo;
  previewNotice: string | null;
  disclaimer: string;
};
export type RelatedVersesResponse = PreviewMetadata & Omit<VerseSemanticProfile, "neighbors"> & {
  neighbors: Array<SemanticNeighbor & SemanticPreview>;
};
export type LeafVersesResponse = PreviewMetadata & Omit<LeafMemberReferences, "verses"> & { verses: SemanticPreview[] };

export type KnowledgeTreeMapNode = {
  id: string; label: string; level: 1 | 2 | 3; parentId: string | null;
  rootId: string; color: string; verseCount: number; x: number; y: number;
};
export type KnowledgeTreeMapData = {
  projection: "pca-normalized-node-centroids";
  disclaimer: string;
  roots: Array<{ id: string; label: string; color: string }>;
  nodes: KnowledgeTreeMapNode[];
  bridges: Array<{ source: string; target: string; score: number }>;
};
