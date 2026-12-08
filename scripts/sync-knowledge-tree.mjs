import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const source = process.argv[2] ?? "/home/admin/Projects/bible-discovery-browser/data/browser-assets-gemma2/knowledge-tree.json";
const destination = new URL("../data/knowledge-tree.json", import.meta.url);
const id = z.string().regex(/^r\d{2}(?:-m\d{2}(?:-l\d{2})?)?$/);
const count = z.number().int().nonnegative();
const text = z.string().trim().min(1);
const score = z.number().finite().min(-1).max(1);
const nodeSchema = z.object({
  id, level: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  parent_id: id.nullable(), child_ids: z.array(id),
  label: text, keywords: z.array(text).min(1),
  verse_count: count.positive(), ot_count: count, nt_count: count,
  boundary_verse_count: count.optional(),
  top_books: z.array(z.object({ book: text, count: count.positive() }).strict()).min(1),
  exemplars: z.array(z.object({
    index: count, passage_id: text, reference: text, text, score
  }).strict()).length(5),
  related_ids: z.array(z.object({ id, score }).strict()),
  verse_indices: z.array(count).optional()
}).strict();
const treeSchema = z.object({
  schema_version: z.literal(1), model_id: text, verse_count: count.positive(),
  disclaimer: text, root_ids: z.array(id).length(14), nodes: z.array(nodeSchema),
  build: z.object({ dimensions: z.literal(768) }).passthrough(),
  provenance: z.object({ source: z.object({ edition: z.literal("World English Bible") }).passthrough() }).passthrough(),
  corpus_id: text, index_id: text, generated_at: z.string().datetime()
}).strict();

// The upstream artifact uses OSIS identifiers and English Protestant references.
const canon = [
  ["Gen", "Genesis", 50], ["Exod", "Exodus", 40], ["Lev", "Leviticus", 27], ["Num", "Numbers", 36],
  ["Deut", "Deuteronomy", 34], ["Josh", "Joshua", 24], ["Judg", "Judges", 21], ["Ruth", "Ruth", 4],
  ["1Sam", "1 Samuel", 31], ["2Sam", "2 Samuel", 24], ["1Kgs", "1 Kings", 22], ["2Kgs", "2 Kings", 25],
  ["1Chr", "1 Chronicles", 29], ["2Chr", "2 Chronicles", 36], ["Ezra", "Ezra", 10], ["Neh", "Nehemiah", 13],
  ["Esth", "Esther", 10], ["Job", "Job", 42], ["Ps", "Psalms", 150], ["Prov", "Proverbs", 31],
  ["Eccl", "Ecclesiastes", 12], ["Song", "Song of Solomon", 8], ["Isa", "Isaiah", 66], ["Jer", "Jeremiah", 52],
  ["Lam", "Lamentations", 5], ["Ezek", "Ezekiel", 48], ["Dan", "Daniel", 12], ["Hos", "Hosea", 14],
  ["Joel", "Joel", 3], ["Amos", "Amos", 9], ["Obad", "Obadiah", 1], ["Jonah", "Jonah", 4],
  ["Mic", "Micah", 7], ["Nah", "Nahum", 3], ["Hab", "Habakkuk", 3], ["Zeph", "Zephaniah", 3],
  ["Hag", "Haggai", 2], ["Zech", "Zechariah", 14], ["Mal", "Malachi", 4], ["Matt", "Matthew", 28],
  ["Mark", "Mark", 16], ["Luke", "Luke", 24], ["John", "John", 21], ["Acts", "Acts", 28],
  ["Rom", "Romans", 16], ["1Cor", "1 Corinthians", 16], ["2Cor", "2 Corinthians", 13], ["Gal", "Galatians", 6],
  ["Eph", "Ephesians", 6], ["Phil", "Philippians", 4], ["Col", "Colossians", 4], ["1Thess", "1 Thessalonians", 5],
  ["2Thess", "2 Thessalonians", 3], ["1Tim", "1 Timothy", 6], ["2Tim", "2 Timothy", 4], ["Titus", "Titus", 3],
  ["Phlm", "Philemon", 1], ["Heb", "Hebrews", 13], ["Jas", "James", 5], ["1Pet", "1 Peter", 5],
  ["2Pet", "2 Peter", 3], ["1John", "1 John", 5], ["2John", "2 John", 1], ["3John", "3 John", 1],
  ["Jude", "Jude", 1], ["Rev", "Revelation", 22]
];
const books = new Map(canon.map(([code, name, chapters]) => [code, { name, chapters }]));

const tree = treeSchema.parse(JSON.parse(await readFile(source, "utf8")));
assert.equal(tree.verse_count, 31_098, "Unexpected corpus size");
assert.equal(tree.model_id, "gemma2", "Unexpected embedding model");
const nodes = new Map(tree.nodes.map((node) => [node.id, node]));
assert.equal(nodes.size, tree.nodes.length, "Duplicate node IDs");
assert.equal(new Set(tree.root_ids).size, 14, "Duplicate root IDs");
const membership = new Map();
const covered = new Set();
const exemplarsByIndex = new Map();
for (const level of [3, 2, 1]) {
  const atLevel = tree.nodes.filter((node) => node.level === level);
  assert.equal(atLevel.length, { 1: 14, 2: 70, 3: 279 }[level], `Unexpected level ${level} count`);
  assert.equal(atLevel.reduce((sum, node) => sum + node.verse_count, 0), tree.verse_count);
  for (const node of atLevel) {
    assert.equal(node.id.split("-").length, level, `Invalid level: ${node.id}`);
    assert.equal(node.ot_count + node.nt_count, node.verse_count, `Invalid testament counts: ${node.id}`);
    assert.equal(node.parent_id, level === 1 ? null : node.id.slice(0, node.id.lastIndexOf("-")));
    assert.equal(new Set(node.child_ids).size, node.child_ids.length);
    const children = node.child_ids.map((childId) => {
      const child = nodes.get(childId);
      assert.ok(child && child.parent_id === node.id && child.level === level + 1, `Invalid child: ${childId}`);
      return child;
    });
    let members;
    if (level === 3) {
      assert.equal(children.length, 0);
      assert.equal(node.verse_indices?.length, node.verse_count, `Missing leaf membership: ${node.id}`);
      members = new Set(node.verse_indices);
      assert.equal(members.size, node.verse_count, `Duplicate leaf members: ${node.id}`);
      for (const index of members) {
        assert.ok(index < tree.verse_count && !covered.has(index), `Invalid or overlapping membership: ${index}`);
        covered.add(index);
      }
    } else {
      assert.ok(level === 1 ? children.length === 5 : children.length >= 3 && children.length <= 4, `Invalid child count: ${node.id}`);
      for (const field of ["verse_count", "ot_count", "nt_count"]) {
        assert.equal(children.reduce((sum, child) => sum + child[field], 0), node[field], `Invalid child ${field}: ${node.id}`);
      }
      members = new Set(children.flatMap((child) => [...membership.get(child.id)]));
    }
    membership.set(node.id, members);
    assert.ok(node.boundary_verse_count === undefined || node.boundary_verse_count <= node.verse_count);
    assert.equal(new Set(node.exemplars.map((exemplar) => exemplar.index)).size, 5);
    for (const exemplar of node.exemplars) {
      assert.ok(members.has(exemplar.index), `Exemplar outside neighborhood: ${node.id}`);
      const match = /^([\w]+)\.(\d+)\.(\d+)$/.exec(exemplar.passage_id);
      assert.ok(match, `Invalid passage ID: ${exemplar.passage_id}`);
      const book = books.get(match[1]);
      assert.ok(book && Number(match[2]) >= 1 && Number(match[2]) <= book.chapters && Number(match[3]) >= 1);
      assert.equal(exemplar.reference, `${book.name} ${Number(match[2])}:${Number(match[3])}`);
      const prior = exemplarsByIndex.get(exemplar.index);
      if (prior) assert.deepEqual(prior, [exemplar.passage_id, exemplar.text], "Inconsistent exemplar at corpus index");
      exemplarsByIndex.set(exemplar.index, [exemplar.passage_id, exemplar.text]);
    }
    for (const related of node.related_ids) {
      assert.ok(related.id !== node.id && nodes.get(related.id)?.level === level, `Invalid bridge: ${related.id}`);
    }
    assert.equal(new Set(node.related_ids.map((related) => related.id)).size, node.related_ids.length);
    for (const topBook of node.top_books) {
      assert.ok(books.has(topBook.book) && topBook.count <= node.verse_count, `Invalid top book: ${topBook.book}`);
    }
  }
}
assert.equal(covered.size, tree.verse_count);
assert.deepEqual(tree.root_ids, tree.nodes.filter((node) => node.level === 1).map((node) => node.id));
for (const node of tree.nodes) {
  if (node.parent_id) assert.ok(nodes.get(node.parent_id)?.child_ids.includes(node.id), `Orphan node: ${node.id}`);
}

// Keep provenance and public-domain attribution; membership arrays never enter the tracked artifact.
const compact = { ...tree, nodes: tree.nodes.map((node) => {
  const compactNode = { ...node };
  delete compactNode.verse_indices;
  return compactNode;
}) };
const output = `${JSON.stringify(compact)}\n`;
const bytes = Buffer.byteLength(output);
assert.ok(bytes < 1024 * 1024, "Compact artifact must stay below 1 MiB");
await mkdir(new URL("../data/", import.meta.url), { recursive: true });
await writeFile(destination, output);
console.log(`Synced ${nodes.size} nodes / ${tree.verse_count} verses to ${fileURLToPath(destination)} (${bytes.toLocaleString()} bytes).`);
