import "server-only";

import path from "node:path";

import { BIBLE_BOOKS } from "@/lib/bible-books";
import { dataLoader, localFileSystem, readAssetJson } from "@/lib/data-assets";
import type {
  GroundedStudyCandidates,
  KnowledgeTreeDetail,
  KnowledgeTreeExemplar,
  KnowledgeTreeMatch,
  KnowledgeTreeMeta,
  KnowledgeTreeNode,
  KnowledgeTreeSummary
} from "@/lib/knowledge-tree-contract";

type CompactTree = {
  schema_version: number;
  model_id: string;
  verse_count: number;
  disclaimer: string;
  root_ids: string[];
  nodes: Array<Omit<KnowledgeTreeNode, "top_books"> & {
    top_books: Array<{ book: string; count: number }>;
  }>;
};

const OSIS_CODES = "Gen Exod Lev Num Deut Josh Judg Ruth 1Sam 2Sam 1Kgs 2Kgs 1Chr 2Chr Ezra Neh Esth Job Ps Prov Eccl Song Isa Jer Lam Ezek Dan Hos Joel Amos Obad Jonah Mic Nah Hab Zeph Hag Zech Mal Matt Mark Luke John Acts Rom 1Cor 2Cor Gal Eph Phil Col 1Thess 2Thess 1Tim 2Tim Titus Phlm Heb Jas 1Pet 2Pet 1John 2John 3John Jude Rev".split(" ");
const booksByCode = new Map(OSIS_CODES.map((code, index) => [code, BIBLE_BOOKS[index]]));
const STOPWORDS = new Set("a an and are as at be bible biblical by can could do does for from help how i in is it me my of on or our passage passages please scripture scriptures should show study tell than that the their them these this to us verse verses want was we what when where which who why with would you your about theme topic".split(" "));

function normalize(input: string): string {
  return input.normalize("NFKD").toLowerCase().replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}

function tokens(input: string): string[] {
  return [...new Set(normalize(input).split(" ").filter((token) => token && !STOPWORDS.has(token)))];
}

type SearchEntry = {
  node: KnowledgeTreeNode;
  label: Set<string>;
  keywords: Set<string>;
  books: Set<string>;
  references: Set<string>;
  text: Set<string>;
  phrases: { label: string; keywords: string[]; exemplars: string[] };
};

let cached: {
  meta: KnowledgeTreeMeta;
  roots: KnowledgeTreeSummary[];
  nodes: Map<string, KnowledgeTreeNode>;
  search?: SearchEntry[];
} | undefined;

function summarize(node: KnowledgeTreeNode): KnowledgeTreeSummary {
  const { id, label, level, parent_id, keywords, verse_count, ot_count, nt_count, top_books } = node;
  return { id, label, level, parent_id, keywords, verse_count, ot_count, nt_count, top_books };
}

export const ensureKnowledgeTreeLoaded = dataLoader(
  () => !!cached,
  loadTree,
  async (assets) => {
    indexTree(await readAssetJson<CompactTree>(assets, "knowledge-tree.json"));
  }
);

function loadTree() {
  if (cached) return cached;
  const { readFileSync } = localFileSystem();
  const tree = JSON.parse(readFileSync(path.join(process.cwd(), "data/knowledge-tree.json"), "utf8")) as CompactTree;
  return indexTree(tree);
}

function indexTree(tree: CompactTree) {
  const nodes = new Map(tree.nodes.map((node): [string, KnowledgeTreeNode] => [node.id, {
    ...node,
    top_books: node.top_books.map((book) => ({ ...book, name: booksByCode.get(book.book)?.name ?? book.book }))
  }]));
  const allNodes = [...nodes.values()];
  cached = {
    meta: {
      schemaVersion: tree.schema_version,
      model: tree.model_id,
      verseCount: tree.verse_count,
      disclaimer: tree.disclaimer,
      counts: {
        roots: tree.root_ids.length,
        mids: allNodes.filter((node) => node.level === 2).length,
        leaves: allNodes.filter((node) => node.level === 3).length
      },
      source: {
        translation: "web", title: "World English Bible", attribution: "eBible.org",
        url: "https://ebible.org/engwebp/copyright.htm", license: "Public Domain"
      }
    },
    nodes,
    roots: tree.root_ids.map((id) => summarize(nodes.get(id)!))
  };
  return cached;
}

// Browsing roots, maps and verse neighbors doesn't require a text index.
function getSearchIndex() {
  const tree = loadTree();
  return tree.search ??= Array.from(tree.nodes.values(), (node) => ({
    node,
    label: new Set(tokens(node.label)),
    keywords: new Set(node.keywords.flatMap(tokens)),
    books: new Set(node.top_books.flatMap((book) => tokens(`${book.book} ${book.name}`))),
    references: new Set(node.exemplars.flatMap((exemplar) => tokens(exemplar.reference))),
    text: new Set(node.exemplars.flatMap((exemplar) => tokens(exemplar.text))),
    phrases: {
      label: normalize(node.label), keywords: node.keywords.map(normalize),
      exemplars: node.exemplars.map((exemplar) => normalize(`${exemplar.reference} ${exemplar.text}`))
    }
  }));
}

export function getKnowledgeTreeMeta(): KnowledgeTreeMeta {
  return loadTree().meta;
}

export function getKnowledgeTreeRoots(): KnowledgeTreeSummary[] {
  return loadTree().roots;
}

export function getKnowledgeTreeNode(id: string): KnowledgeTreeDetail | null {
  const { nodes } = loadTree();
  const node = nodes.get(id);
  if (!node) return null;
  const ancestors: KnowledgeTreeSummary[] = [];
  let parent = node.parent_id ? nodes.get(node.parent_id) : undefined;
  while (parent) {
    ancestors.unshift(summarize(parent));
    parent = parent.parent_id ? nodes.get(parent.parent_id) : undefined;
  }
  return {
    node, ancestors,
    children: node.child_ids.map((childId) => summarize(nodes.get(childId)!)),
    relatedNodes: node.related_ids.map((related) => ({ ...summarize(nodes.get(related.id)!), score: related.score }))
  };
}

function boundedLimit(value: number | undefined, fallback: number, max: number): number {
  return value === undefined || !Number.isFinite(value) ? fallback : Math.max(0, Math.min(max, Math.floor(value)));
}

export function searchKnowledgeTree(query: string, limit = 20): KnowledgeTreeMatch[] {
  const terms = tokens(query).slice(0, 32);
  if (terms.length === 0) return [];
  const phrase = normalize(query);
  const matches: KnowledgeTreeMatch[] = [];
  for (const entry of getSearchIndex()) {
    let score = 0;
    const reasons: string[] = [];
    const fields = [
      ["Label", entry.label, 10], ["Keywords", entry.keywords, 14],
      ["Top books", entry.books, 6], ["Exemplar references", entry.references, 6],
      ["Exemplar text", entry.text, 3]
    ] as const;
    const matchedTerms = new Set<string>();
    for (const [label, haystack, weight] of fields) {
      const found = terms.filter((term) => haystack.has(term));
      if (found.length) {
        score += found.length * weight;
        reasons.push(`${label}: ${found.join(", ")}`);
        found.forEach((term) => matchedTerms.add(term));
      }
    }
    if (!score) continue;
    if (terms.length > 1) {
      const includesPhrase = (text: string) => ` ${text} `.includes(` ${phrase} `);
      if (includesPhrase(entry.phrases.label) || entry.phrases.keywords.some(includesPhrase)) {
        score += 40;
        reasons.push("Exact theme phrase");
      }
      if (entry.phrases.exemplars.some(includesPhrase)) {
        score += 30;
        reasons.push("Exact phrase in an exemplar");
      }
    }
    // Tight keyword coverage favors specific clusters, without boosting broad roots.
    if (terms.every((term) => entry.keywords.has(term) || entry.label.has(term))) {
      score += entry.node.level * 8;
    }
    score *= matchedTerms.size / terms.length;
    matches.push({ ...summarize(entry.node), score: Math.round(score * 100) / 100, matchReasons: reasons });
  }
  return matches.sort((a, b) => b.score - a.score || b.level - a.level || a.id.localeCompare(b.id))
    .slice(0, boundedLimit(limit, 20, 100));
}

function verifiedReference(exemplar: KnowledgeTreeExemplar): string | null {
  const match = /^([\w]+)\.(\d+)\.(\d+)$/.exec(exemplar.passage_id);
  if (!match || !exemplar.text.trim()) return null;
  const book = booksByCode.get(match[1]);
  const chapter = Number(match[2]);
  const verse = Number(match[3]);
  if (!book || chapter < 1 || chapter > book.chapters || verse < 1) return null;
  const reference = `${book.name} ${chapter}:${verse}`;
  // The sync validator additionally verifies corpus membership and consistent source text.
  return reference === exemplar.reference ? reference : null;
}

export function getGroundedStudyCandidates(
  prompt: string,
  options: { maxNeighborhoods?: number; maxPassages?: number } = {}
): GroundedStudyCandidates {
  const maxNeighborhoods = boundedLimit(options.maxNeighborhoods, 3, 3);
  const maxPassages = boundedLimit(options.maxPassages, 8, 8);
  const selected: KnowledgeTreeMatch[] = [];
  if (maxNeighborhoods === 0) return { neighborhoods: [], passages: [] };
  for (const match of searchKnowledgeTree(prompt, 100)) {
    // Avoid spending all three slots on the same branch at different depths.
    if (selected.some((other) => match.id.startsWith(`${other.id}-`) || other.id.startsWith(`${match.id}-`))) continue;
    selected.push(match);
    if (selected.length >= maxNeighborhoods) break;
  }
  const passages: GroundedStudyCandidates["passages"] = [];
  const seen = new Set<string>();
  const exemplars = selected.map((match) => loadTree().nodes.get(match.id)!.exemplars);
  // Round robin gives each selected neighborhood a chance to ground the response.
  for (let index = 0; index < 5 && passages.length < maxPassages; index += 1) {
    for (let neighborhood = 0; neighborhood < selected.length && passages.length < maxPassages; neighborhood += 1) {
      const exemplar = exemplars[neighborhood][index];
      if (!exemplar) continue;
      const reference = verifiedReference(exemplar);
      if (!reference || seen.has(reference)) continue;
      seen.add(reference);
      const text = exemplar.text.trim();
      const snippet = text.length <= 220 ? text : `${text.slice(0, 219).replace(/\s+\S*$/, "")}…`;
      passages.push({ reference, snippet, neighborhoodId: selected[neighborhood].id });
    }
  }
  return {
    neighborhoods: selected.map(({ id, label, keywords }) => ({ id, label, keywords })),
    passages
  };
}
