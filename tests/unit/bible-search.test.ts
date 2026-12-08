import type { Prisma } from "@prisma/client";
import { DatabaseSync } from "node:sqlite";

import { resolvedPassage, searchVerse } from "../helpers/scripture-fixtures";

const mocks = vi.hoisted(() => ({ raw: vi.fn(), words: vi.fn(), verses: vi.fn(), lexicon: vi.fn(), resolve: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { $queryRaw: mocks.raw, bibleWord: { findMany: mocks.words },
  bibleVerse: { findMany: mocks.verses }, bibleLexicon: { findUnique: mocks.lexicon } } }));
vi.mock("@/lib/bible-provider", () => ({ resolvePassageFromBible: mocks.resolve }));

import { bibleSearchInputSchema, parseBibleSearchQuery, searchBible, splitHighlightSegments } from "@/lib/bible-search";
import { BIBLE_SECTIONS, resolveSmartSearchClauses } from "@/lib/bible-search-query";

beforeEach(() => { Object.values(mocks).forEach((mock) => mock.mockReset()); });

function smartClauses(query: string) {
  const parsed = parseBibleSearchQuery(query);
  if (parsed.mode !== "text") throw new Error("Expected text search");
  return resolveSmartSearchClauses(parsed);
}

describe("Bible search query parsing", () => {
  it.each(["John 3:16", "Ps 23:1-6", "1 Cor 13"])("detects reference %s", (query) => {
    expect(parseBibleSearchQuery(query).mode).toBe("reference");
  });
  it.each([["G26", "G26"], ["g0026", "G26"], ["h2617", "H2617"]])("normalizes %s", (query, strong) => {
    expect(parseBibleSearchQuery(query)).toMatchObject({ mode: "strong", strong });
  });
  it("keeps exact phrases together and combines them with AND keywords", () => {
    expect(parseBibleSearchQuery('“good shepherd” life')).toEqual({
      mode: "text", terms: ["good shepherd", "life"],
      includeGroups: [[{ text: "good shepherd", quoted: true }], [{ text: "life", quoted: false }]], excludeTerms: []
    });
    expect(parseBibleSearchQuery("Love faith LOVE")).toMatchObject({ mode: "text", terms: ["love", "faith"] });
    expect(parseBibleSearchQuery('"fear not" "with you"')).toMatchObject({ mode: "text", terms: ["fear not", "with you"] });
  });
  it.each([
    ["love OR charity", [["love", "charity"]]],
    ['"good shepherd" OR "chief shepherd"', [["good shepherd", "chief shepherd"]]],
    ["shepherd love OR mercy OR kindness flock", [["shepherd"], ["love", "mercy", "kindness"], ["flock"]]],
    ["love OR 7", [["love", "7"]]],
    ['love or "OR"', [["love"], ["or"], ["or"]]]
  ])("groups Boolean alternatives in %s", (query, includeGroups) => {
    const parsed = parseBibleSearchQuery(query);
    if (parsed.mode !== "text") throw new Error("Expected text search");
    expect(parsed.includeGroups.map((group) => group.map(({ text }) => text))).toEqual(includeGroups);
    expect(parsed.terms).toEqual([...new Set(includeGroups.flat())]);
  });
  it("parses excluded words and phrases without adding them to highlighted terms", () => {
    expect(parseBibleSearchQuery('shepherd -hireling -"false prophet"')).toEqual({
      mode: "text", includeGroups: [[{ text: "shepherd", quoted: false }]],
      excludeTerms: [{ text: "hireling", quoted: false }, { text: "false prophet", quoted: true }], terms: ["shepherd"]
    });
    expect(parseBibleSearchQuery('-"false prophet"')).toEqual({
      mode: "text", includeGroups: [], excludeTerms: [{ text: "false prophet", quoted: true }], terms: []
    });
  });
  it("drops common word groups in smart mode and keeps exact phrases and mixed OR groups", () => {
    expect(smartClauses("brother in sin")).toMatchObject({
      terms: ["brother", "sin"], wordFormTerms: ["brother", "sin"], exactTerms: [], ignoredStopWords: ["in"]
    });
    expect(smartClauses('"brother in sin"')).toMatchObject({
      terms: ["brother in sin"], includeGroups: [[{ text: "brother in sin", quoted: true }]],
      wordFormTerms: [], exactTerms: ["brother in sin"], ignoredStopWords: []
    });
    expect(smartClauses('in OR sin "the" -of')).toMatchObject({
      terms: ["in", "sin", "the"], ignoredStopWords: [], exactTerms: ["in", "the"],
      excludeTerms: [{ text: "of", quoted: false }]
    });
    expect(smartClauses("in the")).toMatchObject({
      terms: ["in", "the"], exactTerms: ["in", "the"], wordFormTerms: [], ignoredStopWords: []
    });
  });
  it("requires a positive term and bounds the combined term count", () => {
    expect(() => bibleSearchInputSchema.parse({ q: '-sheep -"false prophet"' })).toThrow(/at least one search term/);
    expect(bibleSearchInputSchema.safeParse({ q: 'one OR two three four five -six -seven -"eight nine"' }).success).toBe(true);
    expect(() => bibleSearchInputSchema.parse({ q: 'one OR two three four five -six -seven -"eight nine" -ten' })).toThrow(/at most 8/);
  });
  it("defines the seven canonical sections across the 66 books", () => {
    expect(BIBLE_SECTIONS).toEqual({
      law: { label: "Law", minBookOrder: 1, maxBookOrder: 5 },
      history: { label: "History", minBookOrder: 6, maxBookOrder: 17 },
      poetry: { label: "Poetry & Wisdom", minBookOrder: 18, maxBookOrder: 22 },
      prophets: { label: "Prophets", minBookOrder: 23, maxBookOrder: 39 },
      gospels: { label: "Gospels & Acts", minBookOrder: 40, maxBookOrder: 44 },
      epistles: { label: "Epistles", minBookOrder: 45, maxBookOrder: 65 },
      revelation: { label: "Revelation", minBookOrder: 66, maxBookOrder: 66 }
    });
  });
  it("does not mistake a keyword containing a Strong's code for a code lookup", () => {
    expect(parseBibleSearchQuery("G26 love").mode).toBe("text");
  });
  it("validates defaults, bounds, term count, and control characters", () => {
    expect(bibleSearchInputSchema.parse({ q: "  love\u0000faith  " })).toEqual({
      q: "love faith", translation: "web", testament: "all", match: "smart", section: "all", page: 1, pageSize: 25
    });
    for (const input of [{ q: "" }, { q: "x".repeat(161) }, { q: "one two three four five six seven eight nine" },
      { q: '""' }, { q: "love", page: 0 }, { q: "love", pageSize: 51 }, { q: "love", testament: "other" }]) {
      expect(bibleSearchInputSchema.safeParse(input).success).toBe(false);
    }
    expect(bibleSearchInputSchema.safeParse({ q: "love", translation: "esv" }).success).toBe(true);
    expect(bibleSearchInputSchema.safeParse({ q: "love", translation: "dbs:ENGNASB" }).success).toBe(true);
    expect(bibleSearchInputSchema.safeParse({ q: "John 3:16", translation: "esv" }).success).toBe(true);
    expect(bibleSearchInputSchema.safeParse({ q: "John 3:16", translation: "dbs:ENGNASB" }).success).toBe(true);
  });
});

describe("safe highlight segments", () => {
  function highlighted(text: string, terms: string[], options: Parameters<typeof splitHighlightSegments>[2]) {
    return splitHighlightSegments(text, terms, options).filter((part) => part.highlight).map((part) => part.text);
  }

  it("highlights smart word forms without matching mid-word substrings or unrelated words", () => {
    const input = bibleSearchInputSchema.parse({ q: "brother in sin" });
    const { terms } = smartClauses(input.q);
    const text = "Brother brothers sin sins sinned sinning sinner sinners sinful blessing sing since sincere single sink sinew into king prison sin2 éSin.";
    expect(highlighted(text, terms, { mode: input.match })).toEqual([
      "Brother", "brothers", "sin", "sins", "sinned", "sinning", "sinner", "sinners", "sinful"
    ]);
    expect(splitHighlightSegments(text, terms, { mode: input.match }).map((part) => part.text).join("")).toBe(text);
  });
  it("covers regular and irregular inflections with whole-word bounds", () => {
    expect(highlighted("Forgive forgives forgiving forgiven forgave unforgiven; love loved loving lover lovers; mercy mercies; stop stopped stopping.",
      ["forgive", "love", "mercy", "stop"], { mode: "smart" }))
      .toEqual(["Forgive", "forgives", "forgiving", "forgiven", "forgave", "love", "loved", "loving", "lover", "lovers", "mercy", "mercies", "stop", "stopped", "stopping"]);
    expect(highlighted("Brother brothers and sin sinners", ["brothers", "sinners"], { mode: "smart" }))
      .toEqual(["Brother", "brothers", "sin", "sinners"]);
  });
  it("keeps quoted phrases and quoted single words exact in smart mode", () => {
    const { terms, exactTerms } = smartClauses('"brother in sin" "shepherd"');
    expect(highlighted("brother \n in\tSIN; brothers in sin; brother in sins; shepherd shepherds", terms, { mode: "smart", exactTerms }))
      .toEqual(["brother \n in\tSIN", "shepherd"]);
  });
  it("keeps all terms in explicit exact and substring modes", () => {
    const text = "brother brothers in sin sins blessing into king prison";
    const terms = ["brother", "in", "sin"];
    expect(highlighted(text, terms, { mode: "word" })).toEqual(["brother", "in", "sin"]);
    expect(highlighted(text, terms, { mode: "substring" })).toEqual(["brother", "brother", "in", "sin", "sin", "sin", "in", "in"]);
  });
  it("matches phrases without case sensitivity and preserves all original text", () => {
    const text = "The GOOD shepherd is good.";
    const segments = splitHighlightSegments(text, ["good shepherd", "good"]);
    expect(segments.filter((segment) => segment.highlight).map((segment) => segment.text)).toEqual(["GOOD shepherd", "good"]);
    expect(segments.map((segment) => segment.text).join("")).toBe(text);
  });
  it("highlights whole words with Unicode letter and number boundaries", () => {
    const text = "Son, son. prison season person éson son2 (son)";
    const segments = splitHighlightSegments(text, ["son"], { wholeWord: true });
    expect(segments.filter((segment) => segment.highlight).map((segment) => segment.text)).toEqual(["Son", "son", "son"]);
    expect(segments.map((segment) => segment.text).join("")).toBe(text);
    expect(splitHighlightSegments("the good shepherds and the GOOD shepherd", ["good shepherd"], { wholeWord: true })
      .filter((segment) => segment.highlight).map((segment) => segment.text)).toEqual(["GOOD shepherd"]);
  });
  it("escapes regular expression characters and returns HTML-looking content as plain text", () => {
    const text = '<img src=x onerror=alert(1)> a+b [word]';
    const segments = splitHighlightSegments(text, ["a+b", "[word]", "<img"]);
    expect(segments.filter((segment) => segment.highlight).map((segment) => segment.text)).toEqual(["<img", "a+b", "[word]"]);
    expect(segments.map((segment) => segment.text).join("")).toBe(text);
    expect(segments.every((segment) => typeof segment.text === "string")).toBe(true);
  });
  it("handles empty terms, empty text, no matches, and repeated matches", () => {
    expect(splitHighlightSegments("text", [""])).toEqual([{ text: "text", highlight: false }]);
    expect(splitHighlightSegments("", ["love"])).toEqual([{ text: "", highlight: false }]);
    expect(splitHighlightSegments("word", ["love"])).toEqual([{ text: "word", highlight: false }]);
    expect(splitHighlightSegments("loveLOVE", ["love"]).filter((segment) => segment.highlight)).toHaveLength(2);
  });
});

describe("Bible search data and pagination", () => {
  const books = [{ book: "John", bookOrder: 43, count: 8 }, { book: "Psalms", bookOrder: 19, count: 3 }];
  function textResults(rows = [searchVerse]) {
    mocks.raw.mockResolvedValueOnce(books).mockResolvedValueOnce(rows);
  }
  it("deduplicates all editions by canonical verse and reports matched badges and exact facets", async () => {
    textResults([{ ...searchVerse, translation: "asv" }, { ...searchVerse, translation: "kjv" }, searchVerse]);
    const result = await searchBible(bibleSearchInputSchema.parse({ q: '"good shepherd"', translation: "all" }));
    expect(result).toMatchObject({ mode: "text", total: 11, page: 1, pageSize: 25,
      hits: [{ reference: "John 10:11", translation: "web", matchedTranslations: ["web", "kjv", "asv"] }], summary: { ot: 3, nt: 8, books } });
    if (result.mode !== "text") throw new Error("Expected text search");
    expect(result.hits).toHaveLength(1);
    expect(result.hits[0].compareHref).toContain("translations=web%2Ckjv");
    expect(result.hits[0].source.copyright).toBe("Public Domain");
    const statement = mocks.raw.mock.calls[0][0] as Prisma.Sql;
    expect(statement.values).toEqual(["web", "kjv", "asv", String.raw`\ygood\s+shepherd\y`]);
    expect(statement.sql).toContain('GROUP BY "bookOrder", "chapter", "verse"');
  });
  it("applies canonical testament, alias book, AND terms and database pagination", async () => {
    textResults();
    const result = await searchBible(bibleSearchInputSchema.parse({ q: "good shepherd", translation: "kjv", testament: "nt", book: "Jn", page: 2, pageSize: 5 }));
    expect(result).toMatchObject({ total: 8, page: 2, pageSize: 5 });
    const statement = mocks.raw.mock.calls[1][0] as Prisma.Sql;
    expect(statement.sql).toContain('"bookOrder" >= 40');
    expect(statement.sql).toContain('"bookOrder" IN');
    expect(statement.values).toEqual(["kjv", "good", "shepherd", 43, 5, 5]);
    expect(statement.sql).toContain("LIMIT ? OFFSET ?");
  });
  it("counts OT matches and does not silently drop an unrecognized book filter", async () => {
    textResults();
    expect(await searchBible(bibleSearchInputSchema.parse({ q: "shepherd", testament: "ot" }))).toMatchObject({ total: 3 });
    mocks.raw.mockReset().mockResolvedValue(books);
    expect(await searchBible(bibleSearchInputSchema.parse({ q: "shepherd", book: "zzzzzzzzzzz" }))).toMatchObject({ total: 0, hits: [] });
    expect(mocks.raw).toHaveBeenCalledTimes(1);
  });
  it("binds wildcard and SQL-looking terms as literal search values", async () => {
    textResults();
    await searchBible(bibleSearchInputSchema.parse({ q: '"love%_\\ DROP TABLE"', match: "substring" }));
    const statement = mocks.raw.mock.calls[0][0] as Prisma.Sql;
    expect(statement.sql).toContain('strpos(lower("text"), lower(?)) > 0');
    expect(statement.sql).not.toContain("DROP TABLE");
    expect(statement.values).toContain("love%_\\ drop table");
  });
  it("returns just selected direct-reference verses through the provider", async () => {
    mocks.resolve.mockResolvedValue(resolvedPassage());
    const result = await searchBible(bibleSearchInputSchema.parse({ q: "John 3:16", translation: "all" }));
    expect(mocks.resolve).toHaveBeenCalledWith({ reference: "John 3:16", translation: "web" });
    expect(result).toMatchObject({ mode: "reference", directReference: { reference: "John 3:16", verses: [{ verse: 16 }] } });
    expect(JSON.stringify(result)).not.toContain("Unselected chapter text");
    expect(mocks.raw).not.toHaveBeenCalled();
  });
  it("normalizes original-word tokens for exact occurrence counts and deduplicates samples", async () => {
    mocks.lexicon.mockResolvedValue({ lemma: "ἀγάπη", translit: "agapē", strongsDef: "love" });
    mocks.words.mockResolvedValue(["G0026", "G00260", "G26 G123", "G260"].map((strong) => ({ ...searchVerse, strong })));
    mocks.verses.mockResolvedValue([searchVerse]);
    expect(await searchBible(bibleSearchInputSchema.parse({ q: "g0026" }))).toMatchObject({ mode: "strong", strongMatch: {
      strong: "G26", lemma: "ἀγάπη", transliteration: "agapē", definition: "love", occurrenceCount: 3,
      analyticsHref: "/word-analytics?query=G26", samples: [{ reference: "John 10:11" }]
    } });
    expect(mocks.verses.mock.calls[0][0].where.OR).toHaveLength(1);
    expect(mocks.words.mock.calls[0][0].where.translation).toBe("ugnt");
  });
  it("falls back to local WEB with a notice when keyword search receives a remote translation", async () => {
    textResults();
    const result = await searchBible(bibleSearchInputSchema.parse({ q: "shepherd", translation: "dbs:ENGNASB" }));
    expect(result).toMatchObject({
      mode: "text",
      total: 11,
      notice: expect.stringContaining("showing WEB"),
      hits: [{ translation: "web" }]
    });
    const statement = mocks.raw.mock.calls[0][0] as Prisma.Sql;
    expect(statement.values[0]).toBe("web");
    expect(mocks.resolve).not.toHaveBeenCalled();
  });
  it("returns a useful empty Strong's result without inventing a definition", async () => {
    mocks.lexicon.mockResolvedValue(null);
    mocks.words.mockResolvedValue([]);
    expect(await searchBible(bibleSearchInputSchema.parse({ q: "H9999" }))).toMatchObject({ strongMatch: { lemma: null, definition: null, occurrenceCount: 0, samples: [] } });
    expect(mocks.verses).not.toHaveBeenCalled();
  });
});

describe("search SQL against an in-memory verse corpus", () => {
  let database: DatabaseSync;
  // SQLite exercises the shared SQL filtering and paging path in substring mode.
  const search = (input: Record<string, string | number>) =>
    searchBible(bibleSearchInputSchema.parse({ ...input, match: "substring" }));
  beforeEach(() => {
    database = new DatabaseSync(":memory:");
    database.function("strpos", (text, term) => String(text).indexOf(String(term)) + 1);
    database.exec('CREATE TABLE "BibleVerse" (book TEXT, bookOrder INTEGER, chapter INTEGER, verse INTEGER, translation TEXT, text TEXT)');
    const insert = database.prepare('INSERT INTO "BibleVerse" VALUES (?, ?, ?, ?, ?, ?)');
    for (const row of [
      ["Psalms", 19, 23, 1, "web", "The LORD is my shepherd; he is good."],
      ["John", 43, 10, 11, "web", "I am the GOOD shepherd."],
      ["John", 43, 10, 11, "kjv", "I am the good shepherd."],
      ["John", 43, 10, 11, "asv", "I am the good shepherd."],
      ["John", 43, 10, 14, "web", "I am the good shepherd; I know my own."],
      ["John", 43, 10, 14, "kjv", "I am the good shepherd, and know my sheep."],
      ["Luke", 42, 2, 8, "web", "A shepherd heard good news."],
      ["John", 43, 10, 12, "esv", "Excluded private edition: good shepherd."],
      ["John", 43, 10, 13, "dbs:ENGNASB", "Excluded remote edition: good shepherd."]
    ]) insert.run(...row);
    // The query is executed as SQL, with only PostgreSQL's integer cast removed
    // and its strpos function registered. This checks filtering and paging rather
    // than reproducing the search algorithm in a mock.
    mocks.raw.mockImplementation(async (statement: Prisma.Sql) =>
      database.prepare(statement.sql.replace(/::int\b/g, "")).all(...statement.values as Array<string | number>));
  });
  afterEach(() => database.close());

  it("distinguishes literal phrases from AND keywords, independent of case", async () => {
    expect(await search({ q: '"good shepherd"', translation: "all" })).toMatchObject({ total: 2, summary: { ot: 0, nt: 2 } });
    expect(await search({ q: "good shepherd", translation: "all" })).toMatchObject({ total: 4, summary: { ot: 1, nt: 3 } });
    expect(await search({ q: "shepherd missingword" })).toMatchObject({ total: 0, hits: [] });
  });
  it("executes AND groups, OR alternatives, and exclusions before filtering and paging", async () => {
    const q = 'shepherd good OR LORD -own -"good news"';
    const all = await search({ q });
    expect(all).toMatchObject({ total: 2, hits: [{ reference: "Psalms 23:1" }, { reference: "John 10:11" }] });
    const filtered = await search({ q, section: "gospels", testament: "nt", book: "Jn", pageSize: 1 });
    expect(filtered).toMatchObject({ total: 1, hits: [{ reference: "John 10:11" }], summary: { ot: 1, nt: 1 } });
    expect(await search({ q, section: "prophets", book: "Jn" }))
      .toMatchObject({ total: 0, hits: [], summary: { ot: 1, nt: 1 } });
  });
  it("paginates distinct locations while keeping all matched editions on the same page", async () => {
    const first = await search({ q: '"good shepherd"', translation: "all", book: "Jn", testament: "nt", pageSize: 1 });
    expect(first).toMatchObject({ total: 2, hits: [{ reference: "John 10:11", matchedTranslations: ["web", "kjv", "asv"] }] });
    if (first.mode !== "text") throw new Error("Expected text search");
    expect(first.hits).toHaveLength(1);
    expect(await search({ q: '"good shepherd"', translation: "all", page: 2, pageSize: 1 }))
      .toMatchObject({ total: 2, hits: [{ reference: "John 10:14", matchedTranslations: ["web", "kjv"] }] });
    expect(await search({ q: '"good shepherd"', translation: "all", page: 3, pageSize: 1 }))
      .toMatchObject({ total: 2, hits: [] });
  });
  it("uses canonical testament boundaries, book aliases, and selected translation scope", async () => {
    expect(await search({ q: "shepherd", testament: "ot", book: "Ps" }))
      .toMatchObject({ total: 1, hits: [{ reference: "Psalms 23:1" }] });
    expect(await search({ q: "shepherd", testament: "nt", book: "John", translation: "asv" }))
      .toMatchObject({ total: 1, hits: [{ reference: "John 10:11", translation: "asv" }] });
    expect(await search({ q: "shepherd", testament: "ot", book: "John" }))
      .toMatchObject({ total: 0, hits: [] });
  });
});
