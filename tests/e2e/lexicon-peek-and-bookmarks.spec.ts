import { expect, test, type Page } from "@playwright/test";

import { getLocalBibleVersion, toBibleSourceInfo } from "../../lib/bible";
import type { WordAnalyticsPayload } from "../../lib/word-analytics";

test.use({ viewport: { width: 390, height: 844 } });

test.beforeEach(async ({ page }) => {
  await page.route("**/api/auth/session", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/account", (route) => route.fulfill({ json: { account: { preferredLanguage: "eng" } } }));
  await page.route("**/api/bible/translations", (route) => route.fulfill({ json: { translations: [], remoteAvailable: false } }));
  await page.route("**/api/word-lens", (route) => {
    const { reference, translation, mode } = route.request().postDataJSON();
    const [chapterReference, verseText] = reference.split(":");
    const verse = Number(verseText);
    const target = getLocalBibleVersion(translation)!;
    const original = getLocalBibleVersion("ugnt")!;

    return route.fulfill({ json: {
      mode, reference, chapterReference, translation, translationName: target.title,
      targetSource: toBibleSourceInfo(target), selectedVerse: { verse, text: "In the beginning was the Word." },
      sourceTranslation: original.value, sourceTranslationName: original.title,
      originalSource: toBibleSourceInfo(original), sourceText: "λόγος",
      rows: [{
        position: 1, original: "λόγος", aiTranslation: "word", glossSource: "lexicon_fallback",
        transliteration: "logos", note: "", lemma: "λόγος", strong: "G3056", strongNormalized: "G3056",
        strongsDef: "Something said", kjvDef: "word", morph: "N", partOfSpeech: "noun",
        type: "", gender: "", number: "", state: "", long: "Noun"
      }],
      alignmentSummary: { totalTokens: 1, aiAlignedCount: 0, lexiconFallbackCount: 1, unmappedCount: 0 },
      notice: null, previousReference: verse > 1 ? `${chapterReference}:${verse - 1}` : null,
      nextReference: `${chapterReference}:${verse + 1}`
    } });
  });
});

function watchPageErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

async function expectNoOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
}

async function mockLexicon(page: Page) {
  const queries: string[] = [];
  await page.route("**/api/word-analytics", (route) => {
    const { query } = route.request().postDataJSON();
    expect(route.request().method()).toBe("POST");
    expect(route.request().postDataJSON()).toEqual({ query, page: 1, pageSize: 10 });
    queries.push(query);
    const root = query === "G3056";
    const lemma = root ? "λόγος" : "λέγω";
    const payload: WordAnalyticsPayload = {
      query: { input: query, resolvedStrong: query, resolvedLemma: lemma, sourceTranslation: "ugnt" },
      lexicon: {
        lemma, translit: root ? "logos" : "legō", pronunciation: root ? "log'-os" : "leg'-o",
        strongsDef: root ? "Something said, including a thought." : "To say or speak.",
        kjvDef: root ? "word, saying" : "speak, tell", derivation: root ? "From G3004." : null
      },
      bookStats: ["Matthew", "Mark", "Luke", "John", "Acts", "Romans"].map((book, index) => ({
        book, bookOrder: 40 + index, count: index + 1, firstReference: `${book} 1:1`, lastReference: `${book} 1:1`
      })),
      morphologyStats: [],
      occurrences: { book: "Matthew", page: 1, pageSize: 10, total: 1, items: [] }
    };
    return route.fulfill({ json: payload });
  });
  return queries;
}

test("lexicon peek pivots in place, restores focus and caches repeat opens", async ({ page }) => {
  const errors = watchPageErrors(page);
  const queries = await mockLexicon(page);
  await page.goto("/word-lens?ref=John+1%3A1&translation=web&mode=lexical");

  const tile = page.locator(".wordLensTile").filter({ has: page.locator("#word-lens-tile-1") });
  const trigger = tile.getByRole("button", { name: "Peek at G3056" });
  await expect(tile.locator("#word-lens-tile-1 a")).toHaveAttribute("href", "/word-analytics?strong=G3056");
  await trigger.click();
  const peek = page.getByRole("region", { name: /Strong’s G\d+/ });
  await expect(peek.getByText("Something said, including a thought.")).toBeVisible();
  await expect(peek.getByText("λόγος", { exact: true })).toHaveAttribute("dir", "ltr");
  await expect(peek.getByText("log'-os", { exact: true })).toBeVisible();
  await expect(peek.getByText("word, saying", { exact: true })).toBeVisible();
  await expect(peek.getByText("21 occurrences")).toBeVisible();
  await expect(peek.getByRole("list", { name: "Top books by occurrence" }).getByRole("listitem"))
    .toHaveText(["Romans · 6", "Acts · 5", "John · 4", "Luke · 3", "Mark · 2"]);
  await expectNoOverflow(page);
  await peek.getByRole("link", { name: "G3004" }).click();
  await expect(peek.getByText("To say or speak.")).toBeVisible();
  await expect(peek.getByRole("link", { name: "Open full concordance →" })).toHaveAttribute("href", "/word-analytics?strong=G3004");
  await expect(page).toHaveURL(/\/word-lens\?ref=John\+1%3A1/);
  await page.keyboard.press("Escape");
  await expect(peek).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(peek.getByText("Something said, including a thought.")).toBeVisible();
  expect(queries).toEqual(["G3056", "G3004"]);
  expect(errors).toEqual([]);
});

test("interlinear verse steps and picker retain the edition and mode", async ({ page }) => {
  const errors = watchPageErrors(page);
  await page.goto("/word-lens?ref=John+1%3A2&translation=kjv&mode=lexical");

  async function expectVerse(reference: string, mode: string) {
    await expect(page.getByRole("heading", { name: reference, exact: true })).toBeVisible();
    const params = new URL(page.url()).searchParams;
    expect([params.get("ref"), params.get("translation"), params.get("mode")]).toEqual([reference, "kjv", mode]);
  }

  await expectVerse("John 1:2", "lexical");
  await page.keyboard.press("[");
  await expectVerse("John 1:1", "lexical");
  await page.keyboard.press("]");
  await expectVerse("John 1:2", "lexical");
  const referenceInput = page.getByRole("textbox", { name: "Verse reference" });
  await referenceInput.press("]");
  await expect(referenceInput).toHaveValue(/\]/);
  await expectVerse("John 1:2", "lexical");

  await page.getByRole("button", { name: "Quick jump (Ctrl+K or /)" }).click();
  const palette = page.getByRole("dialog", { name: "Quick jump" });
  await palette.getByRole("button", { name: "Close" }).focus();
  await page.keyboard.press("]");
  await page.keyboard.press("Escape");
  await expectVerse("John 1:2", "lexical");
  const picker = page.getByRole("form", { name: "Jump to a verse" });
  await expect(picker.getByLabel("Book", { exact: true })).toHaveValue("john");
  await expect(picker.getByLabel("Chapter", { exact: true })).toHaveValue("1");
  await expect(picker.getByRole("spinbutton", { name: "Verse", exact: true })).toHaveValue("2");
  await picker.getByLabel("Book", { exact: true }).selectOption("romans");
  await picker.getByLabel("Chapter", { exact: true }).selectOption("5");
  await picker.getByRole("spinbutton", { name: "Verse", exact: true }).fill("8");
  await picker.getByRole("button", { name: "Go" }).click();
  await expectVerse("Romans 5:8", "lexical");
  await page.getByRole("button", { name: /AI-Align to/ }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get("mode")).toBe("ai");
  await page.keyboard.press("]");
  await expectVerse("Romans 5:9", "ai");
  await expectNoOverflow(page);
  expect(errors).toEqual([]);
});

test("chapter reading resumes and local bookmarks persist, jump and clear on mobile", async ({ page }) => {
  const errors = watchPageErrors(page);
  await mockLexicon(page);
  await page.goto("/passage/john/1?translation=web");
  const verse = page.locator("#verse-2");
  const drawer = page.locator("#verse-study-drawer");
  await verse.click();
  await drawer.getByRole("button", { name: "Bookmark", exact: true }).click();
  await expect(drawer.getByRole("button", { name: "Bookmarked", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(drawer.getByText("Bookmark saved on this device.")).toBeVisible();
  await page.reload();
  await verse.click();
  await expect(drawer.getByRole("button", { name: "Bookmarked", exact: true })).toHaveAttribute("aria-pressed", "true");

  await drawer.getByRole("tab", { name: "Original Words (Interlinear)" }).click();
  const drawerPeek = drawer.getByRole("button", { name: "Peek at G3056" });
  await drawerPeek.click();
  await expect(drawer.getByText("Something said, including a thought.")).toBeVisible();
  await expectNoOverflow(page);
  await page.keyboard.press("Escape");
  await expect(drawer.getByRole("region", { name: "Strong’s G3056" })).toHaveCount(0);
  await expect(drawerPeek).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);

  await page.goto("/");
  const continueReading = page.getByRole("link", { name: "Continue reading: John 1 →" });
  await expect(continueReading).toHaveAttribute("href", "/passage/john/1?translation=web");
  await expectNoOverflow(page);
  await page.goto("/read");
  await expect(continueReading).toBeVisible();
  await page.getByText("Saved Bookmarks", { exact: true }).click();
  const saved = page.locator(".savedBookmarks");
  await expect(saved.getByText("Saved privately on this device.")).toBeVisible();
  await expect(saved.getByRole("link", { name: "John 1:2" })).toHaveAttribute("href", /ref=John\+1%3A2#verse-2$/);
  await expectNoOverflow(page);

  const openJump = page.getByRole("button", { name: "Quick jump (Ctrl+K or /)" });
  await openJump.click();
  const bookmarkGroup = page.getByRole("dialog", { name: "Quick jump" }).getByRole("group", { name: "Bookmarks" });
  await expect(bookmarkGroup.getByRole("option")).toHaveText("John 1:2");
  await expectNoOverflow(page);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/passage\/john\/1\?.+#verse-2$/);
  await expect(verse).toHaveClass(/highlightInline/);

  await page.locator("#verse-1").click();
  await drawer.getByRole("button", { name: "Bookmark", exact: true }).click();
  await expect(drawer.getByRole("button", { name: "Bookmarked", exact: true })).toBeVisible();
  await page.goto("/read");
  await page.getByText("Saved Bookmarks", { exact: true }).click();
  await saved.getByRole("button", { name: "Remove bookmark for John 1:2" }).click();
  await expect(saved.getByRole("link", { name: "John 1:2" })).toHaveCount(0);
  await expect(saved.getByRole("link", { name: "John 1:1" })).toBeVisible();
  await saved.getByRole("button", { name: "Clear all bookmarks" }).click();
  await expect(saved).toHaveCount(0);
  await openJump.click();
  await expect(bookmarkGroup).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Clear continue reading" }).click();
  await expect(continueReading).toHaveCount(0);
  await page.goto("/");
  await expect(continueReading).toHaveCount(0);
  expect(errors).toEqual([]);
});
