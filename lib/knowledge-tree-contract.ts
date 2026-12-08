// Shared wire types only: the client must never import the artifact or server engine.
export type KnowledgeTreeExemplar = {
  index: number;
  passage_id: string;
  reference: string;
  text: string;
  score: number;
};

export type KnowledgeTreeSummary = {
  id: string;
  label: string;
  level: 1 | 2 | 3;
  parent_id: string | null;
  keywords: string[];
  verse_count: number;
  ot_count: number;
  nt_count: number;
  top_books: Array<{ book: string; name: string; count: number }>;
};

export type KnowledgeTreeNode = KnowledgeTreeSummary & {
  child_ids: string[];
  exemplars: KnowledgeTreeExemplar[];
  related_ids: Array<{ id: string; score: number }>;
  boundary_verse_count?: number;
};

export type KnowledgeTreeMeta = {
  schemaVersion: number;
  model: string;
  verseCount: number;
  disclaimer: string;
  counts: { roots: number; mids: number; leaves: number };
  source: { translation: "web"; title: string; attribution: string; url: string; license: string };
};

export type KnowledgeTreeDetail = {
  node: KnowledgeTreeNode;
  ancestors: KnowledgeTreeSummary[];
  children: KnowledgeTreeSummary[];
  relatedNodes: Array<KnowledgeTreeSummary & { score: number }>;
};

export type KnowledgeTreeMatch = KnowledgeTreeSummary & {
  score: number;
  matchReasons: string[];
};

export type GroundedStudyCandidates = {
  neighborhoods: Array<{ id: string; label: string; keywords: string[] }>;
  passages: Array<{ reference: string; snippet: string; neighborhoodId: string }>;
};

export type KnowledgeTreeResponse = { meta: KnowledgeTreeMeta } & (
  | { roots: KnowledgeTreeSummary[] }
  | KnowledgeTreeDetail
  | { query: string; matches: KnowledgeTreeMatch[] }
);
