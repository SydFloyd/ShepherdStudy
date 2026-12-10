import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { getLocalBibleVersion, toBibleSourceInfo } from "../../lib/bible";
import type { BibleSourceInfo, BibleVersion } from "../../lib/bible";
import type { BibleSearchResponse, SearchVerseHit } from "../../lib/bible-search";
import type { KnowledgeTreeDetail, KnowledgeTreeMeta, KnowledgeTreeSummary } from "../../lib/knowledge-tree-contract";
import type { LeafVersesResponse } from "../../lib/semantic-contract";
import { buildPassagePath } from "../../lib/scripture";
import type { StudyResponsePayload } from "../../lib/study-contract";
import type { CompareResponse } from "../../lib/verse-compare-contract";
import type { LexiconEntry, WordAnalyticsPayload } from "../../lib/word-analytics";

const web = getLocalBibleVersion("web")!;
const webSource = toBibleSourceInfo(web);
const nasb: BibleVersion = { ...web, value: "dbs:ENGNASB", provider: "dbs", providerId: "ENGNASB", title: "New American Standard Bible", label: "NASB", copyright: "NASB test edition attribution" };
const esv: BibleVersion = { ...web, value: "esv", provider: "esv", providerId: "esv", title: "English Standard Version", label: "ESV", copyright: "ESV test edition attribution" };
const fallbackNotice = "Keyword and Strong’s searches run over local public-domain English editions (showing WEB).";

function links(reference: string) {
  const params = new URLSearchParams({ ref: reference, translation: "web" });
  return { chapterPath: buildPassagePath(reference, "web")!, compareHref: `/compare?${params}`, wordLensHref: `/word-lens?${params}`, studyHref: `/study?${params}` };
}
function hit(): SearchVerseHit {
  return { book: "John", bookOrder: 43, chapter: 10, verse: 11, reference: "John 10:11", translation: "web", translationName: web.title,
    text: "I am the good shepherd. The good shepherd lays down his life for the sheep.", source: webSource, matchedTranslations: ["web"], ...links("John 10:11") };
}
function keywordPayload(translation: string): BibleSearchResponse {
  return { mode: "text", query: "shepherd", terms: ["shepherd"], match: "smart", section: "all", total: 1, page: 1, pageSize: 20, hits: [hit()],
    relatedNeighborhoods: [],
    summary: { ot: 0, nt: 1, books: [{ book: "John", bookOrder: 43, count: 1 }] },
    ...(translation.startsWith("dbs:") || translation === "esv" ? { notice: fallbackNotice } : {}) };
}
async function mockSearch(page: Page) {
  await page.route("**/api/bible/search?**", (route) => {
    const params = new URL(route.request().url()).searchParams;
    const query = params.get("q");
    const matchParam = params.get("match");
    const match = matchParam === "word" || matchParam === "substring" ? matchParam : "smart";
    let payload: BibleSearchResponse;
    if (query === "son") {
      const section = params.get("section") === "gospels" ? "gospels" : "all";
      const john = { ...hit(), text: "His Son went to the prison." };
      const isaiah = { ...hit(), book: "Isaiah", bookOrder: 23, chapter: 9, verse: 6, reference: "Isaiah 9:6",
        text: "Unto us a son is given.", ...links("Isaiah 9:6") };
      const book = params.get("book");
      const hits = [isaiah, john].filter((verse) => (section === "all" || verse.bookOrder >= 40) && (!book || verse.book === book));
      payload = { mode: "text", query, terms: [query], match, section, total: hits.length, page: 1, pageSize: 25, hits,
        relatedNeighborhoods: [],
        summary: { ot: 1, nt: 1, books: [{ book: "Isaiah", bookOrder: 23, count: 1 }, { book: "John", bookOrder: 43, count: 1 }] } };
    } else if (query === "brother in sin") {
      const matthew = { ...hit(), book: "Matthew", bookOrder: 40, chapter: 18, verse: 15, reference: "Matthew 18:15",
        text: "If your brother sins against you, go, show him his fault between you and him alone.", ...links("Matthew 18:15") };
      const john = { ...hit(), book: "1 John", bookOrder: 62, chapter: 5, verse: 16, reference: "1 John 5:16",
        text: "If anyone sees his brother sinning a sin not leading to death, he shall ask.", ...links("1 John 5:16") };
      const genesis = { ...hit(), book: "Genesis", bookOrder: 1, chapter: 27, verse: 35, reference: "Genesis 27:35",
        text: "Your brother came with deceit, and has taken away your blessing.", ...links("Genesis 27:35") };
      const hits = match === "word" ? [] : match === "substring" ? [genesis, matthew, john] : [matthew, john];
      payload = { mode: "text", query, match, section: "all", total: hits.length, page: 1, pageSize: 25, hits,
        terms: match === "smart" ? ["brother", "sin"] : ["brother", "in", "sin"],
        ...(match === "smart" ? { ignoredStopWords: ["in"] } : {}),
        relatedNeighborhoods: [{ id: "nt-repentance", label: "Repentance and Forgiveness" }],
        summary: { ot: hits.filter((verse) => verse.bookOrder <= 39).length, nt: hits.filter((verse) => verse.bookOrder >= 40).length,
          books: hits.map(({ book, bookOrder }) => ({ book, bookOrder, count: 1 })) } };
    } else if (query === "G26") {
      payload = { mode: "strong", strongMatch: { strong: "G26", lemma: "ἀγάπη", transliteration: "agápē", definition: "Love, affection, benevolence.", occurrenceCount: 116, analyticsHref: "/word-analytics?query=G26", samples: [hit()] } };
    } else if (query === "John 3:16" || query === "1 Cor 10:13") {
      const corinthians = query.startsWith("1 Cor");
      const reference = corinthians ? "1 Corinthians 10:13" : query;
      payload = { mode: "reference", directReference: { reference, translation: "web", translationName: web.title, source: webSource,
        verses: [{ verse: corinthians ? 13 : 16, paragraph: 1, text: corinthians ? "God is faithful, who will not allow you to be tempted above what you are able." : "For God so loved the world, that he gave his one and only Son." }], ...links(reference) } };
    } else payload = keywordPayload(params.get("translation") ?? "web");
    return route.fulfill({ json: payload });
  });
}
async function searchFor(page: Page, query: string) {
  await page.getByRole("searchbox", { name: "Keywords, reference, or Strong's number" }).fill(query);
  await page.getByRole("button", { name: "Search", exact: true }).click();
}
function sourceFor(translation: string): BibleSourceInfo {
  return toBibleSourceInfo(translation === nasb.value ? nasb : translation === "esv" ? esv : getLocalBibleVersion(translation)!);
}

async function mockCompare(page: Page) {
  const requests: Array<{ reference: string; translations: string[] }> = [];
  await page.route("**/api/verse-compare", (route) => {
    const input = route.request().postDataJSON() as { reference: string; translations: string[] };
    requests.push(input);
    const columns = input.translations.map((translation) => {
      const source = sourceFor(translation);
      const text = translation === "kjv" ? "For God so loved the world, that he gave his only begotten Son." : "For God so loved the world, that he gave his one and only Son.";
      return { translation, translationName: source.title, source, verses: [{ verse: 16, paragraph: 1, text }] };
    });
    const payload: CompareResponse = { reference: input.reference, previousReference: null, nextReference: null, columns, left: columns[0], right: columns[1] };
    return route.fulfill({ json: payload });
  });
  return requests;
}

// A catch-all prevents accidental DB/AI traffic when new effects are introduced.
// The Knowledge Tree (including map=1) deliberately uses its real, bundled data.
const pageErrors = new WeakMap<Page, string[]>();
test.beforeEach(async ({ page }) => {
  const errors: string[] = []; pageErrors.set(page, errors);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/knowledge-tree") return route.continue();
    if (path === "/api/auth/session") return route.fulfill({ json: {} });
    if (path === "/api/study/threads") return route.fulfill({ json: { threads: [] } });
    if (path === "/api/account") return route.fulfill({ json: { account: { preferredLanguage: "eng" } } });
    if (path === "/api/bible/translations") return route.fulfill({ json: { translations: [nasb, esv], remoteAvailable: true } });
    await route.fulfill({ status: 500, json: { error: `Unmocked E2E endpoint: ${path}` } });
    throw new Error(`Add an explicit fixture for ${route.request().method()} ${path}`);
  });
});
test.afterEach(async ({ page }) => { expect(pageErrors.get(page)).toEqual([]); });

test("Scripture-first home exposes every primary navigation link and routes an abbreviated reference", async ({ page }) => {
  // Reading is server-rendered, so page.route cannot intercept its server-side DB
  // call. Stub only this navigation destination; reader rendering has integration
  // coverage. Assertions here verify the real entry form's canonical URL.
  await page.route("**/passage/1-corinthians/10?**", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Passage navigation destination</title>" }));
  await page.goto("/?translation=web");
  await expect(page.getByRole("heading", { name: "Begin with Scripture." })).toBeVisible();
  const nav = page.locator("nav.nav");
  for (const [name, href] of [["Read", "/read"], ["Explore", "/explore"], ["Study", "/study"]]) {
    await expect(nav.getByRole("link", { name, exact: true })).toHaveAttribute("href", href);
  }
  await nav.getByRole("button", { name: "Tools", exact: true }).click();
  for (const [name, href] of [["Search", "/search"], ["Compare", "/compare"], ["Interlinear", "/word-lens"], ["Lexicon", "/word-analytics"], ["Memorize", "/memorize"]]) {
    await expect(nav.getByRole("menuitem", { name, exact: true })).toHaveAttribute("href", href);
  }
  await page.keyboard.press("Escape");
  await page.getByRole("textbox", { name: "Read, search, or ask a study question" }).fill("1 Cor 10:13");
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(page).toHaveURL(/\/passage\/1-corinthians\/10\?/);
  const destination = new URL(page.url());
  expect(destination.searchParams.get("ref")).toBe("1 Corinthians 10:13");
  expect(destination.searchParams.get("translation")).toBe("web");
});

for (const translation of ["dbs:ENGNASB", "esv"]) {
  test(`home keyword entry with ${translation} selects local WEB search`, async ({ page }) => {
    await mockSearch(page);
    await page.goto(`/?${new URLSearchParams({ translation })}`);
    await expect(page.getByRole("combobox", { name: "Bible version" })).toHaveValue(translation === "esv" ? "ESV" : "NASB");
    await page.getByRole("textbox", { name: "Read, search, or ask a study question" }).fill("shepherd");
    await page.getByRole("button", { name: "Open", exact: true }).click();
    await expect(page).toHaveURL(/\/search\?q=shepherd&translation=web$/);
    await expect(page.locator(".searchVerseText mark")).toHaveText(["shepherd", "shepherd"]);
  });
}

test("66-book reading directory expands and collapses chapter links while preserving translation", async ({ page }) => {
  await page.goto("/read?translation=kjv");
  await expect(page.getByRole("heading", { name: "Read Scripture", exact: true })).toBeVisible();
  await expect(page.locator(".bibleBook")).toHaveCount(66);
  await expect(page.getByRole("heading", { name: "Old Testament", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "New Testament", exact: true })).toBeVisible();
  const summary = page.locator(".bibleBook summary").filter({ hasText: /^Genesis/ });
  const chapters = page.getByRole("navigation", { name: "Genesis chapters" });
  await summary.click();
  await expect(chapters).toBeVisible();
  await expect(chapters.getByRole("link")).toHaveCount(50);
  await expect(chapters.getByRole("link", { name: "Genesis 1", exact: true })).toHaveAttribute("href", "/passage/genesis/1?translation=kjv");
  await expect(chapters.getByRole("link", { name: "Genesis 50", exact: true })).toHaveAttribute("href", "/passage/genesis/50?translation=kjv");
  await summary.click();
  await expect(chapters).toBeHidden();
});

test("keyword search highlights Scripture and shows attribution and passage actions", async ({ page }) => {
  await mockSearch(page);
  await page.goto("/search");
  await searchFor(page, "shepherd");
  await expect(page).toHaveURL(/q=shepherd/);
  await expect(page.locator(".searchVerseResult")).toHaveCount(1);
  await expect(page.locator(".searchVerseText mark")).toHaveText(["shepherd", "shepherd"]);
  const result = page.locator(".searchVerseResult");
  await expect(result.getByRole("link", { name: "John 10:11" })).toHaveAttribute("href", links("John 10:11").chapterPath);
  await expect(result.getByRole("link", { name: "Interlinear" })).toHaveAttribute("href", links("John 10:11").wordLensHref);
  await expect(result.locator(".scriptureAttribution")).toContainText("World English Bible");
});

test("match modes and canonical section facets update the URL and results", async ({ page }) => {
  await mockSearch(page);
  await page.goto("/search?q=son&book=John&match=substring");
  const john = page.locator(".searchVerseResult").filter({ has: page.getByRole("heading", { name: "John 10:11" }) });
  await expect(john.locator("mark")).toHaveText(["Son", "son"]);

  const match = page.getByRole("combobox", { name: "Match" });
  await match.selectOption({ label: "Exact words" });
  await expect(page).toHaveURL(/match=word/);
  await expect(match).toHaveValue("word");
  await expect(john.locator("mark")).toHaveText(["Son"]);
  await expect(john.locator(".searchVerseText")).toContainText("prison");

  const gospels = page.getByRole("link", { name: "Gospels & Acts (1)", exact: true });
  await gospels.click();
  await expect(page).toHaveURL(/section=gospels/);
  const params = new URL(page.url()).searchParams;
  expect(params.get("page")).toBe("1");
  expect(params.has("book")).toBe(false);
  await expect(page.locator(".searchVerseResult")).toHaveCount(1);
  await expect(john).toBeVisible();
  await expect(page.getByRole("link", { name: "Prophets (1)", exact: true })).toBeVisible();
  await expect(gospels).toHaveAttribute("aria-current", "true");

  await page.getByRole("link", { name: "Clear filters" }).click();
  await expect(page).toHaveURL("/search?q=son&page=1");
  await expect(match).toHaveValue("smart");
  await expect(page.locator(".searchVerseResult")).toHaveCount(2);
});

test("smart search highlights word forms and keeps neighborhood links available with zero exact hits", async ({ page }) => {
  await mockSearch(page);
  await page.goto("/search");
  await searchFor(page, "brother in sin");
  const match = page.getByRole("combobox", { name: "Match" });
  await expect(match).toHaveValue("smart");
  await expect(page.getByRole("status").filter({ hasText: "matching verses" })).toContainText("Ignored common word “in”");
  await expect(page.locator(".searchVerseText mark")).toHaveText(["brother", "sins", "brother", "sinning", "sin"]);
  await expect(page.getByRole("heading", { name: "Genesis 27:35" })).toHaveCount(0);
  const neighborhoods = page.getByRole("complementary", { name: "Related Meaning Neighborhoods" });
  await expect(neighborhoods.getByRole("link", { name: "Repentance and Forgiveness" })).toHaveAttribute("href", "/explore?node=nt-repentance");
  await expect(neighborhoods.getByRole("link", { name: /Private AI Study/ })).toHaveAttribute("href", "/study?prompt=brother+in+sin");

  await match.selectOption({ label: "Exact words" });
  await expect(match).toHaveValue("word");
  await expect(page).toHaveURL(/match=word/);
  await expect(page.getByText("No verses match these terms and filters.", { exact: false })).toBeVisible();
  await expect(neighborhoods).toBeVisible();
  await expect(page.getByText("Ignored common word", { exact: false })).toHaveCount(0);

  await match.selectOption({ label: "Contains text" });
  await expect(match).toHaveValue("substring");
  await expect(page).toHaveURL(/match=substring/);
  const genesis = page.locator(".searchVerseResult").filter({ has: page.getByRole("heading", { name: "Genesis 27:35" }) });
  await expect(genesis.locator("mark")).toHaveText(["brother", "sin"]);
  await page.goBack();
  await expect(match).toHaveValue("word");
  await expect(page.locator(".searchVerseResult")).toHaveCount(0);
});

for (const parallel of [false, true]) {
  test(`find in chapter filters and highlights John 1 in ${parallel ? "parallel" : "single-column"} view`, async ({ page }) => {
    await page.goto(`/passage/john/1?translation=web${parallel ? "&parallel=kjv" : ""}`, { waitUntil: "networkidle" });
    const toggle = page.getByRole("button", { name: "Find in chapter" });
    const reader = page.getByRole("article", { name: "John 1" });
    const find = reader.getByRole("search", { name: "Find in chapter" });
    const input = find.getByRole("searchbox");
    const requests: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (["fetch", "xhr"].includes(request.resourceType()) && !url.searchParams.has("_rsc")) {
        requests.push(request.url());
      }
    });

    await toggle.click();
    await expect(input).toBeFocused();
    await input.fill(parallel ? "through" : "thing");
    await expect(find.getByRole("status")).toHaveText("1 matching verse in this chapter");
    await expect(reader.locator("mark")).toHaveText([parallel ? "through" : "things"]);
    await expect(reader.locator("#verse-1")).toHaveCount(0);
    await expect(reader.locator("#verse-3")).toBeVisible();
    if (parallel) await expect(reader.locator("#parallel-verse-3")).toBeVisible();

    await input.fill("zzznomatch");
    await expect(find.getByRole("status")).toHaveText("0 matching verses in this chapter");
    await find.getByRole("button", { name: "Clear" }).click();
    await expect(input).toHaveValue("");
    await expect(reader.locator("#verse-1")).toBeVisible();

    await input.fill("beginning");
    await expect(find.getByRole("status")).toHaveText("2 matching verses in this chapter");
    await input.press("Escape");
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(find).toHaveCount(0);
    await expect(reader.locator("#verse-3")).toBeVisible();
    expect(requests).toEqual([]);
  });
}

test("remote keyword deep links display the graceful local fallback notice", async ({ page }) => {
  await mockSearch(page);
  await page.goto("/search?q=shepherd&translation=dbs%3AENGNASB");
  await expect(page.getByRole("status")).toContainText(fallbackNotice);
  await expect(page.locator(".searchVerseResult")).toContainText("WEB");
  await expect(page.locator(".searchVerseText mark")).toHaveText(["shepherd", "shepherd"]);
  await expect(page.locator("main").getByRole("alert")).toHaveCount(0);
});

test("Strong's search opens a lexical card with concordance and Scripture links", async ({ page }) => {
  await mockSearch(page);
  await page.goto("/search");
  await searchFor(page, "G26");
  const card = page.locator(".searchLexiconCard");
  await expect(card).toContainText("G26");
  await expect(card).toContainText("ἀγάπη");
  await expect(card).toContainText("Love, affection, benevolence.");
  await expect(card).toContainText("116 word occurrences");
  await expect(card.getByRole("link", { name: "Lexicon & Concordance" })).toHaveAttribute("href", "/word-analytics?query=G26");
  await expect(page.locator(".searchVerseResult")).toHaveCount(1);
});

for (const [query, reference] of [["1 Cor 10:13", "1 Corinthians 10:13"], ["John 3:16", "John 3:16"]]) {
  test(`direct reference search resolves ${query} with chapter and study links`, async ({ page }) => {
    await mockSearch(page);
    await page.goto("/search?translation=web");
    await searchFor(page, query);
    const card = page.locator(".searchReferenceCard");
    await expect(card.getByRole("heading", { name: reference, exact: true })).toBeVisible();
    await expect(card.locator(".scriptureText")).toContainText(query.startsWith("1 Cor") ? "God is faithful" : "For God so loved the world");
    await expect(card.getByRole("link", { name: "Read chapter" })).toHaveAttribute("href", links(reference).chapterPath);
    await expect(card.getByRole("link", { name: "Study", exact: true })).toHaveAttribute("href", links(reference).studyHref);
  });
}

test("comparison switches from two-column Diff to three-translation Parallel and synchronizes the URL", async ({ page }) => {
  const requests = await mockCompare(page);
  await page.goto("/compare?ref=John+3%3A16&translations=web%2Ckjv&view=diff");
  await expect(page.locator(".comparePanel")).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Diff", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".diffToken.added").first()).toBeVisible();
  await expect(page.locator(".diffToken.removed").first()).toBeVisible();
  await expect(page.locator(".comparePanel .scriptureAttribution")).toHaveCount(2);
  await page.getByRole("button", { name: "+ Add translation", exact: true }).click();
  await expect(page.locator(".parallelTranslationRow")).toHaveCount(3);
  await expect(page.getByRole("button", { name: "Parallel by verse", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "Diff", exact: true })).toBeDisabled();
  const params = new URL(page.url()).searchParams;
  expect(params.get("translations")).toBe("web,kjv,asv"); expect(params.get("view")).toBe("parallel"); expect(params.get("ref")).toBe("John 3:16");
  expect(requests.at(-1)).toEqual({ reference: "John 3:16", translations: ["web", "kjv", "asv"] });
  await expect(page.locator(".parallelAttributions .scriptureAttribution")).toHaveCount(3);
  await expect(page.locator(".parallelAttributions")).toContainText("American Standard Version");
  await page.reload();
  await expect(page.locator(".parallelTranslationRow")).toHaveCount(3);
});

test("real Knowledge Tree loads 14 regions, filters branches, and draws the Constellation canvas", async ({ page }) => {
  const response = await page.request.get("/api/knowledge-tree");
  expect(response.ok()).toBe(true);
  const { meta, roots } = await response.json() as { meta: KnowledgeTreeMeta; roots: KnowledgeTreeSummary[] };
  expect(roots).toHaveLength(14); expect(meta.verseCount).toBe(31_098);
  await page.goto("/explore");
  await expect(page.locator(".exploreNodeList > li")).toHaveCount(14);
  for (const root of roots) await expect(page.locator(".exploreNodeList").getByRole("link", { name: new RegExp(root.label) })).toHaveAttribute("href", `/explore?node=${root.id}`);
  const filterResponse = page.waitForResponse((result) => new URL(result.url()).pathname === "/api/knowledge-tree" && new URL(result.url()).searchParams.get("q") === "Shebaniah");
  await page.getByRole("searchbox", { name: "Find a neighborhood" }).fill("Shebaniah");
  const matches = (await (await filterResponse).json()).matches as KnowledgeTreeSummary[];
  expect(matches.length).toBeGreaterThan(0); expect(matches.length).toBeLessThan(14);
  await expect(page.locator(".exploreNodeList > li")).toHaveCount(matches.length);
  await expect(page.locator(".exploreMatchReason").first()).toBeVisible();
  await page.getByRole("searchbox", { name: "Find a neighborhood" }).fill("zzznomatchingneighborhood");
  await expect(page.getByText("No matching neighborhoods. Try a shorter keyword or a Bible book name.")).toBeVisible();
  await page.getByRole("searchbox", { name: "Find a neighborhood" }).fill("");
  await expect(page.locator(".exploreNodeList > li")).toHaveCount(14);
  await page.getByRole("button", { name: "Map", exact: true }).click();
  await expect(page.getByRole("button", { name: "Map", exact: true })).toHaveAttribute("aria-pressed", "true");
  const canvas = page.getByRole("img", { name: /363 semantic neighborhoods/ });
  await expect(canvas).toBeVisible();
  await expect(page.locator(".mapLegend > li")).toHaveCount(14);
  await expect.poll(() => canvas.evaluate((element: HTMLCanvasElement) => {
    const pixels = element.getContext("2d")!.getImageData(0, 0, element.width, element.height).data;
    return pixels.some((value, index) => index % 4 === 3 && value > 0);
  })).toBe(true);
  await page.getByRole("button", { name: "Tree", exact: true }).click();
  await expect(canvas).toHaveCount(0);
});

test("browsing real tree branches opens a leaf and hydrates its paginated Scripture members", async ({ page }) => {
  await page.route("**/api/bible/related?**", (route) => {
    const params = new URL(route.request().url()).searchParams;
    expect(params.get("leaf")).toBe("r01-m01-l01"); expect(params.get("translation")).toBe("web"); expect(params.get("pageSize")).toBe("25");
    const pageNumber = Number(params.get("page"));
    const reference = pageNumber === 1 ? "Psalm 23:1" : "John 10:11";
    const payload: LeafVersesResponse = { leafId: "r01-m01-l01", page: pageNumber, pageSize: 25, total: 67, totalPages: 3,
      previewTranslation: "web", previewSource: webSource, previewNotice: null, disclaimer: "Exploratory discovery aid.",
      verses: [{ reference, book: pageNumber === 1 ? "Psalms" : "John", chapter: pageNumber === 1 ? 23 : 10, verse: pageNumber === 1 ? 1 : 11,
        text: pageNumber === 1 ? "Yahweh is my shepherd: I shall lack nothing." : hit().text, ...links(reference) }] };
    return route.fulfill({ json: payload });
  });
  await page.goto("/explore");
  await page.locator('.exploreNodeList a[href="/explore?node=r01"]').click();
  await expect(page.locator(".exploreNodeList > li")).toHaveCount(5);
  await page.locator('.exploreNodeList a[href="/explore?node=r01-m01"]').click();
  await page.locator('.exploreNodeList a[href="/explore?node=r01-m01-l01"]').click();
  await expect(page).toHaveURL(/node=r01-m01-l01$/);
  const browser = page.locator(".leafMemberBrowser");
  await browser.locator("summary").click();
  await expect(browser.locator(".semanticPreview .scriptureText")).toHaveText("Yahweh is my shepherd: I shall lack nothing.");
  await expect(browser.getByRole("link", { name: "Read", exact: true })).toHaveAttribute("href", links("Psalm 23:1").chapterPath);
  await expect(browser.getByRole("button", { name: "Previous", exact: true })).toBeDisabled();
  await browser.getByRole("button", { name: "Next", exact: true }).click();
  await expect(browser.getByRole("status")).toContainText("Page 2 of 3");
  await expect(browser.locator(".semanticPreview .scriptureText")).toHaveText(hit().text);
  await browser.getByRole("button", { name: "Next", exact: true }).click();
  await expect(browser.getByRole("status")).toContainText("Page 3 of 3");
  await expect(browser.getByRole("button", { name: "Next", exact: true })).toBeDisabled();
});

const chesed: LexiconEntry = { strong: "H2617", language: "hebrew", lemma: "חֶסֶד", translit: "chesed", pronunciation: "kheh-sed", derivation: "from H2616", strongsDef: "Kindness, lovingkindness, mercy; steadfast covenant love.", kjvDef: "mercy, kindness, lovingkindness" };
for (const query of ["chesed", "mercy"]) {
  test(`lexicon search for ${query} opens definitions, derivation links, morphology, and English verse previews`, async ({ page }) => {
    await page.route("**/api/word-analytics?**", (route) => {
      const params = new URL(route.request().url()).searchParams;
      expect(params.get("mode")).toBe("lexicon"); expect(params.get("q")).toBe(query);
      // An exact transliteration resolves directly; an English meaning offers roots.
      const items = query === "chesed" ? [chesed] : [chesed, { ...chesed, strong: "H7356", lemma: "רַחַם", translit: "racham" }];
      return route.fulfill({ json: { query, language: "all", page: 1, pageSize: 20, total: items.length, totalPages: 1, items } });
    });
    await page.route("**/api/word-analytics", (route) => {
      const { query: strong } = route.request().postDataJSON();
      expect(["H2617", "H2616"]).toContain(strong);
      const payload: WordAnalyticsPayload = { query: { input: strong, resolvedStrong: strong, resolvedLemma: chesed.lemma, sourceTranslation: "uhb" },
        lexicon: { ...chesed, ...(strong === "H2616" ? { strongsDef: "To be kind; to show mercy." } : {}) },
        bookStats: [{ book: "Psalms", bookOrder: 19, count: 2, firstReference: "Psalm 23:6", lastReference: "Psalm 136:1" }],
        morphologyStats: [{ label: "Noun", count: 2 }], occurrences: { book: null, page: 1, pageSize: 25, total: 2,
          items: [{ reference: "Psalm 23:6", chapter: 23, verse: 6, position: 1, previewWords: ["חֶסֶד"], englishText: "Surely goodness and loving kindness shall follow me all the days of my life.",
            ...links("Psalm 23:6"), readHref: links("Psalm 23:6").chapterPath }] } };
      return route.fulfill({ json: payload });
    });
    await page.goto("/word-analytics");
    await page.getByRole("searchbox", { name: "Strong's number, original word, transliteration, or English meaning" }).fill(query);
    await page.getByRole("button", { name: "Search", exact: true }).click();
    if (query === "mercy") {
      await expect(page.getByRole("heading", { name: "Lexicon Matches", exact: true })).toBeVisible();
      await page.locator(".lexiconMatchList").getByRole("link", { name: /H2617/ }).click();
    }
    await expect(page.getByRole("heading", { name: /H2617 חֶסֶד/ })).toBeVisible();
    await expect(page.locator(".lexiconDetails")).toContainText(chesed.strongsDef!);
    const root = page.locator(".lexiconDetails").getByRole("link", { name: "H2616", exact: true });
    await expect(root).toHaveAttribute("href", "/word-analytics?strong=H2616");
    await expect(page.locator(".lexiconMorphology")).toContainText("Noun · 2");
    await expect(page.locator(".lexiconEnglish")).toContainText("Surely goodness and loving kindness");
    await expect(page.getByRole("navigation", { name: "Study Psalm 23:6" }).getByRole("link", { name: "Read chapter" })).toHaveAttribute("href", links("Psalm 23:6").chapterPath);
    await root.click();
    await expect(page.getByRole("heading", { name: /H2616 חֶסֶד/ })).toBeVisible();
    await expect(page.locator(".lexiconDetails")).toContainText("To be kind; to show mercy.");
  });
}

test("grounded Study exposes related neighborhoods that open the real explorer", async ({ page }) => {
  const detailResponse = await page.request.get("/api/knowledge-tree?node=r01-m01");
  expect(detailResponse.ok()).toBe(true);
  const { node } = await detailResponse.json() as KnowledgeTreeDetail;
  await page.route("**/api/study", (route) => {
    expect(route.request().method()).toBe("POST");
    const payload: StudyResponsePayload = { mode: "prompt_only", modeName: "Topical Discovery", assistantBehaviorName: "Topical Scout",
      answer: "Read the passage in context, then bring your questions to prayer and your local church.", context: "", relevance: "", passage: null, recommendations: [], saved: false,
      relatedNeighborhoods: [{ id: node.id, label: node.label, keywords: node.keywords }] };
    return route.fulfill({ json: payload });
  });
  await page.goto("/study");
  await page.getByPlaceholder("Enter a verse, verses, or question").fill("How can I study faithful life together?");
  await page.getByRole("button", { name: "Send study request" }).click();
  await expect(page.getByText("Read the passage in context, then bring your questions to prayer and your local church.", { exact: true })).toBeVisible();
  const neighborhoods = page.getByRole("navigation", { name: "Related exploratory neighborhoods" });
  await expect(neighborhoods).toContainText("algorithmic discovery aids, not doctrinal authority");
  const link = neighborhoods.getByRole("link", { name: `${node.label} →`, exact: true });
  await expect(link).toHaveAttribute("href", `/explore?node=${node.id}`);
  await link.click();
  await expect(page).toHaveURL(`/explore?node=${node.id}`);
  await expect(page.getByRole("heading", { name: node.label, exact: true })).toBeVisible();
});

test.describe("mobile navigation and layout", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("copies the five-way English comparison with attributions on mobile", async ({ page, context }) => {
    const requests = await mockCompare(page);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/compare?ref=John+3%3A16&translations=web%2Ckjv");
    await expect(page.locator(".comparePanel")).toHaveCount(2);
    await page.getByRole("button", { name: "NASB · ESV · WEB · KJV · ASV", exact: true }).click();

    await expect(page.locator(".parallelTranslationRow")).toHaveCount(5);
    const translations = [nasb.value, "esv", "web", "kjv", "asv"];
    expect(requests.at(-1)).toEqual({ reference: "John 3:16", translations });
    const layout = await page.evaluate(() => ({ document: document.documentElement.scrollWidth, viewport: document.documentElement.clientWidth }));
    expect(layout.document).toBeLessThanOrEqual(layout.viewport);

    const copy = page.getByRole("button", { name: "Copy comparison" });
    await copy.click();
    await expect(page.getByRole("status").filter({ hasText: "Comparison copied with attributions." })).toBeVisible();
    const text = await page.evaluate(() => navigator.clipboard.readText());
    expect(text).toMatch(/^John 3:16\n\n/);
    for (const translation of translations) {
      const source = sourceFor(translation);
      expect(text).toContain(`${source.title}\n16 `);
      expect(text).toContain(source.copyright);
    }

    await page.getByRole("button", { name: "Public domain (WEB · KJV · ASV)", exact: true }).click();
    await expect(page.locator(".parallelTranslationRow")).toHaveCount(3);
    expect(requests.at(-1)).toEqual({ reference: "John 3:16", translations: ["web", "kjv", "asv"] });
    await page.evaluate(() => {
      Object.defineProperty(navigator.clipboard, "writeText", { value: () => Promise.reject(new Error("Clipboard unavailable")) });
    });
    await copy.click();
    await expect(page.getByRole("status").filter({ hasText: "Couldn’t access the clipboard." })).toBeVisible();
  });

  test("menu toggles, Escape closes it, navigation closes it, and key pages fit the viewport", async ({ page }) => {
    await mockSearch(page);
    await page.goto("/");
    const toggle = page.getByRole("button", { name: "Menu", exact: true });
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    for (const name of ["Read", "Explore", "Study", "Search", "Compare", "Interlinear", "Lexicon", "Memorize"]) await expect(page.getByRole("menuitem", { name, exact: true })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click(); await toggle.click();
    await expect(page.getByRole("menu")).toHaveCount(0);
    await toggle.click(); await page.getByRole("menuitem", { name: "Read", exact: true }).click();
    await expect(page).toHaveURL("/read");
    await expect(page.getByRole("menu")).toHaveCount(0);
    for (const [path, heading] of [["/", "Begin with Scripture."], ["/read", "Read Scripture"], ["/explore", "Explore Scripture by Meaning"], ["/search?q=shepherd&translation=web", "Search Scripture"]]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { name: heading, exact: true })).toBeVisible();
      if (path === "/read") await page.locator(".bibleBook summary").filter({ hasText: /^Genesis/ }).click();
      if (path === "/explore") {
        await expect(page.locator(".exploreNodeList > li")).toHaveCount(14);
        await page.getByRole("button", { name: "Map", exact: true }).click();
        await expect(page.locator("canvas")).toBeVisible();
      }
      if (path.startsWith("/search")) await expect(page.locator(".searchVerseResult")).toHaveCount(1);
      const layout = await page.evaluate(() => ({ document: document.documentElement.scrollWidth, viewport: document.documentElement.clientWidth }));
      expect(layout.document, `Horizontal overflow on ${path}`).toBeLessThanOrEqual(layout.viewport);
    }
  });
});
