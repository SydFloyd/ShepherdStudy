import { expect, test } from "@playwright/test";
import { getLocalBibleVersion, toBibleSourceInfo } from "../../lib/bible";

function lensPayload(mode: "lexical" | "ai", translation = "web", cached = false, reference = "John 1:1") {
  const target = getLocalBibleVersion(translation)!;
  const original = getLocalBibleVersion("ugnt")!;
  return {
    reference, chapterReference: "John 1", translation, translationName: target.title,
    targetSource: toBibleSourceInfo(target), selectedVerse: { verse: 1, text: "In the beginning was the Word." },
    sourceTranslation: "ugnt", sourceTranslationName: original.title, originalSource: toBibleSourceInfo(original), sourceText: "λόγος",
    mode, cached, notice: null, previousReference: null, nextReference: "John 1:2",
    rows: [{ position: 1, original: "λόγος", aiTranslation: mode === "ai" ? "Word" : "word", glossSource: mode === "ai" ? "ai_aligned" : "lexicon_fallback",
      transliteration: "logos", note: "", lemma: "λόγος", strong: "G3056", strongNormalized: "G3056", strongsDef: "Word, speech, reason.", kjvDef: "word, saying",
      morph: "Gr,N,,,,,NMS,", partOfSpeech: "noun", type: "", gender: "masculine", number: "singular", state: "nominative", long: "N,NMS" }],
    alignmentSummary: { totalTokens: 1, aiAlignedCount: mode === "ai" ? 1 : 0, lexiconFallbackCount: mode === "ai" ? 0 : 1,
      unmappedCount: 0, matchedTargetTokens: mode === "ai" ? 1 : 0, targetTokenCount: 5, targetMatchRatio: mode === "ai" ? 0.2 : 0 }
  };
}

test.beforeEach(async ({ page }) => {
  await page.route("**/api/auth/session", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/account", (route) => route.fulfill({ json: { account: { preferredLanguage: "eng" } } }));
  await page.route("**/api/bible/translations", (route) => route.fulfill({ json: { translations: [], remoteAvailable: false } }));
});

test("instant lexical deep link loads local glosses and upgrades to AI alignment in place", async ({ page }) => {
  const modes: string[] = [];
  await page.route("**/api/word-lens", (route) => {
    const input = route.request().postDataJSON(); modes.push(input.mode);
    return route.fulfill({ json: lensPayload(input.mode, input.translation) });
  });
  await page.goto("/word-lens?ref=John+1:1&translation=web&mode=lexical");
  await expect(page.locator(".wordLensTileGloss.lexicon_fallback")).toHaveText("word");
  await expect(page.getByRole("button", { name: "Instant Lexical (No AI)", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#word-lens-tile-1 a")).toHaveAttribute("href", "/word-analytics?strong=G3056");
  expect(modes).toEqual(["lexical"]);
  await page.getByRole("button", { name: /^AI-Align to/ }).click();
  await expect(page.locator(".wordLensTileGloss.ai_aligned")).toHaveText("Word");
  expect(modes).toEqual(["lexical", "ai"]);
  await expect(page).toHaveURL(/mode=ai/);
});

for (const status of [429, 503]) {
  test(`AI ${status} recovers with the instant lexical fallback`, async ({ page }) => {
    const modes: string[] = [];
    await page.route("**/api/word-lens", (route) => {
      const input = route.request().postDataJSON(); modes.push(input.mode);
      expect(input).toMatchObject({ reference: "John 1:1", translation: "web" });
      return input.mode === "ai" ? route.fulfill({ status, json: { error: status === 429 ? "Daily interlinear limit reached." : "AI provider is unconfigured." } })
        : route.fulfill({ json: lensPayload("lexical") });
    });
    await page.goto("/word-lens?ref=John+1:1&translation=web");
    const error = page.locator("main").getByRole("alert");
    await expect(error).toContainText(status === 429 ? "Daily interlinear limit" : "unconfigured");
    await error.getByRole("button", { name: "View Instant Lexical Interlinear (No AI)", exact: true }).click();
    await expect(page.locator(".wordLensTileGloss.lexicon_fallback")).toHaveText("word");
    await expect(page.getByRole("button", { name: /^AI-Align to/ })).toBeVisible();
    await expect(error).toHaveCount(0);
    expect(modes).toEqual(["ai", "lexical"]);
  });
}

test("lexical browsing keeps verse navigation and translation changes free of AI requests", async ({ page }) => {
  const requests: Array<{ mode: string; translation: string; reference: string }> = [];
  await page.route("**/api/word-lens", (route) => {
    const input = route.request().postDataJSON(); requests.push(input);
    return route.fulfill({ json: lensPayload(input.mode, input.translation, false, input.reference) });
  });
  await page.goto("/word-lens?ref=John+1:1&translation=web&mode=lexical");
  await expect(page.locator(".wordLensTileStrip")).toBeVisible();
  await page.getByRole("combobox", { name: "Version", exact: true }).fill("King James");
  await page.getByRole("listbox", { name: "Version" }).getByRole("option").filter({ hasText: "KJV" }).click();
  await expect(page).toHaveURL(/translation=kjv/);
  await page.getByRole("button", { name: "Next ->", exact: true }).click();
  await expect(page.getByRole("heading", { name: "John 1:2", exact: true })).toBeVisible();
  expect(requests.map(({ mode }) => mode)).toEqual(["lexical", "lexical", "lexical"]);
  expect(requests.at(-1)).toMatchObject({ mode: "lexical", translation: "kjv", reference: "John 1:2" });
});

test("an existing AI cache alignment is labeled and needs no upgrade", async ({ page }) => {
  await page.route("**/api/word-lens", (route) => {
    expect(route.request().postDataJSON().mode).toBe("lexical");
    return route.fulfill({ json: lensPayload("ai", "web", true) });
  });
  await page.goto("/word-lens?ref=John+1:1&translation=web&mode=lexical");
  await expect(page.getByText("AI-aligned (cached)", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /^AI-Align to/ })).toHaveCount(0);
});

test("Instant Lexical can replace an AI request while it is still loading", async ({ page }) => {
  const modes: string[] = [];
  await page.route("**/api/word-lens", (route) => {
    const input = route.request().postDataJSON(); modes.push(input.mode);
    // Leave AI pending so the reader can switch modes before it responds.
    if (input.mode === "lexical") return route.fulfill({ json: lensPayload("lexical") });
  });
  await page.goto("/word-lens?ref=John+1:1&translation=web");
  await expect.poll(() => modes).toEqual(["ai"]);
  await expect(page.getByRole("textbox", { name: "Verse reference" })).toHaveValue("John 1:1");
  await page.getByRole("button", { name: "Instant Lexical (No AI)", exact: true }).click();
  await expect(page.locator(".wordLensTileGloss.lexicon_fallback")).toHaveText("word");
  await expect(page.getByRole("button", { name: /^AI-Align to/ })).toBeEnabled();
  expect(modes).toEqual(["ai", "lexical"]);
});
