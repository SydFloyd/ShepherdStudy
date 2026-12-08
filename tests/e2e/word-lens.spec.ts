import { expect, test } from "@playwright/test";

import { getLocalBibleVersion, toBibleSourceInfo } from "../../lib/bible";

function lensPayload(reference: string, translation: string) {
  const hebrew = reference.startsWith("Genesis");
  const original = getLocalBibleVersion(hebrew ? "uhb" : "ugnt")!;
  const target = getLocalBibleVersion(translation) ?? {
    ...getLocalBibleVersion("web")!, value: translation, provider: "dbs" as const,
    providerId: "ENGNASB", title: "NASB", label: "NASB"
  };
  return {
    reference, chapterReference: hebrew ? "Genesis 1" : "John 1", translation,
    translationName: target.title, targetSource: toBibleSourceInfo(target), selectedVerse: { verse: 1, text: "In the beginning was the Word." },
    sourceTranslation: original.value, sourceTranslationName: original.title,
    originalSource: toBibleSourceInfo(original), sourceText: hebrew ? "בְּרֵאשִׁית בָּרָא אֱלֹהִים" : "Ἐν ἀρχῇ λόγος",
    rows: (hebrew ? ["בְּרֵאשִׁית", "בָּרָא", "אֱלֹהִים"] : ["Ἐν", "ἀρχῇ", "λόγος"]).map((word, index) => ({
      position: index + 1, original: word, aiTranslation: index === 0 ? "In" : index === 1 ? "beginning" : "",
      glossSource: index === 0 ? "ai_aligned" : index === 1 ? "lexicon_fallback" : "unmapped",
      transliteration: "sample", note: index === 0 ? "The sense can mean an origin or starting point." : "",
      lemma: word, strong: hebrew ? "H7225" : "G1722", strongNormalized: hebrew ? "H7225" : "G1722",
      strongsDef: "Lexical definition", kjvDef: "beginning", morph: "N", partOfSpeech: "noun",
      type: "", gender: "", number: "", state: "", long: "N"
    })),
    alignmentSummary: { totalTokens: 3, aiAlignedCount: 1, lexiconFallbackCount: 1, unmappedCount: 1,
      matchedTargetTokens: 1, targetTokenCount: 5, targetMatchRatio: 0.2 },
    notice: null, previousReference: null, nextReference: hebrew ? "Genesis 1:2" : "John 1:2"
  };
}

for (const [reference, direction] of [["John 1:1", "ltr"], ["Genesis 1:1", "rtl"]]) {
  test(`interlinear deep links, provenance and keyboard selection (${direction})`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/api/auth/session", (route) => route.fulfill({ json: {} }));
    await page.route("**/api/account", (route) => route.fulfill({ json: { account: { preferredLanguage: "eng" } } }));
    const remote = { ...getLocalBibleVersion("web")!, value: "dbs:ENGNASB", provider: "dbs", providerId: "ENGNASB", label: "NASB", title: "NASB" };
    await page.route("**/api/bible/translations", (route) => route.fulfill({ json: { translations: [remote], remoteAvailable: true } }));
    await page.route("**/api/word-lens", (route) => {
      const input = route.request().postDataJSON();
      return route.fulfill({ json: lensPayload(input.reference, input.translation) });
    });
    await page.route("**/api/word-lens/map", (route) => {
      const input = route.request().postDataJSON();
      return route.fulfill({ json: lensPayload(input.reference, input.translation) });
    });

    await page.goto(`/word-lens?${new URLSearchParams({ ref: reference, translation: "dbs:ENGNASB" })}`);
    await expect(page.getByRole("heading", { name: reference, exact: true })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Verse reference" })).toHaveValue(reference);
    await expect(page.locator(".wordLensTileStrip")).toHaveAttribute("dir", direction);
    await expect(page.getByRole("complementary", { name: "Alignment sources" })).toContainText("3 words · 1 AI-aligned to NASB · 1 Strong’s lexicon · 1 unmapped");
    await expect(page.locator(".wordLensTileGloss.lexicon_fallback")).toHaveText("beginning");
    await expect(page.locator("#word-lens-tile-1 a")).toHaveAttribute("href", `/word-analytics?strong=${direction === "rtl" ? "H7225" : "G1722"}`);

    await page.locator("#word-lens-tile-2 button").hover();
    await expect(page.locator(".wordLensRow").nth(1)).toHaveClass(/active/);
    await page.locator("#word-lens-tile-2 button").click();
    await expect(page.locator("#word-lens-row-button-2")).toBeFocused();
    await expect(page.locator("#word-lens-details-2")).toBeVisible();
    await page.locator("#word-lens-row-button-1").focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#word-lens-tile-1")).toHaveClass(/active/);
    await expect(page.locator("#word-lens-details-1")).toBeVisible();

    const actions = page.getByRole("navigation", { name: "Study this passage" });
    await expect(actions.getByRole("link", { name: "Read chapter" })).toHaveAttribute("href", /translation=dbs%3AENGNASB/);
    await expect(actions.getByRole("link", { name: "Compare translations" })).toHaveAttribute("href", /\/compare\?ref=/);
    await expect(actions.getByRole("link", { name: "Study passage" })).toHaveAttribute("href", /\/study\?ref=/);

    const translationRequest = page.waitForRequest((request) => request.url().endsWith("/api/word-lens/map"));
    await page.getByRole("combobox", { name: "Version", exact: true }).fill("King James");
    await page.getByRole("listbox", { name: "Version" }).getByRole("option").filter({ hasText: "KJV" }).click();
    expect((await translationRequest).postDataJSON().translation).toBe("kjv");
    await expect(page).toHaveURL(/translation=kjv/);
    await expect(page.locator(".wordLensTransparency")).toContainText("1 AI-aligned to King James Version");
    await expect(page.locator(".wordLensTileGloss.lexicon_fallback")).toHaveText("beginning");
    await expect(page.locator(".wordLensNoteCol").filter({ hasText: "The sense can mean" })).toHaveCount(0);

    await page.getByRole("button", { name: "Next ->", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`ref=${reference.startsWith("John") ? "John" : "Genesis"}\\+1%3A2.*translation=kjv`));
    await expect(page.locator(".wordLensRow")).toHaveCount(3);
    expect(errors).toEqual([]);
  });
}
