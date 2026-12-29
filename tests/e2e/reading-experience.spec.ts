import { expect, test, type Page } from "@playwright/test";

import type { LexiconSearchPayload } from "../../lib/word-analytics";

const preferencesKey = "shepherdstudy.readingPrefs.v1";
const recentKey = "shepherdstudy.recentJumps.v1";

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/bible/translations") return route.fulfill({ json: { translations: [], remoteAvailable: false } });
    await route.fulfill({ status: 500, json: { error: `Unmocked endpoint: ${path}` } });
    throw new Error(`Reading experience must not need a DB or AI: ${path}`);
  });
});

async function openDisplay(page: Page) {
  await page.getByRole("button", { name: "Display", exact: true }).click();
  return page.getByRole("dialog", { name: "Reading display preferences" });
}

async function openReadDirectory(page: Page) {
  await page.goto("/read");
  // Shortcuts attach after hydration; do not race a keypress against that effect.
  await expect(page.locator("html")).toHaveAttribute("data-theme", /parchment|dark|high-contrast/);
}

test("the language filter survives a reload and can return to all languages", async ({ page }) => {
  await openReadDirectory(page);
  const picker = page.getByRole("combobox", { name: "Bible version" });
  const language = page.getByRole("combobox", { name: "Language" });
  await picker.click();
  await language.selectOption("heb");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "parchment");
  await picker.click();
  await expect(language).toHaveValue("heb");
  await language.selectOption("");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "parchment");
  await picker.click();
  await expect(language).toHaveValue("");
});

test("display preferences apply, persist after reload, and reset every default", async ({ page }) => {
  await openReadDirectory(page);
  const root = page.locator("html");
  let display = await openDisplay(page);
  await display.getByRole("button", { name: "Dark", exact: true }).click();
  await expect(root).toHaveAttribute("data-theme", "dark");
  await display.getByRole("button", { name: "High contrast", exact: true }).click();
  await expect(root).toHaveAttribute("data-theme", "high-contrast");
  await display.getByRole("button", { name: "Large", exact: true }).click();
  await display.getByRole("button", { name: "Sans", exact: true }).click();
  await display.getByRole("button", { name: "Verse per line", exact: true }).click();
  await display.getByRole("button", { name: "Hide", exact: true }).click();
  await expect(root).toHaveAttribute("data-font-size", "lg");
  await expect(root).toHaveAttribute("data-font-family", "sans");
  await expect(root).toHaveAttribute("data-reading-layout", "verse-per-line");
  await expect(root).toHaveAttribute("data-verse-numbers", "hide");
  await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "{}"), preferencesKey)).toEqual({
    theme: "high-contrast", fontSize: "lg", fontFamily: "sans", layout: "verse-per-line", verseNumbers: "hide"
  });
  await page.reload();
  for (const [attribute, value] of [["theme", "high-contrast"], ["font-size", "lg"], ["font-family", "sans"], ["reading-layout", "verse-per-line"], ["verse-numbers", "hide"]]) {
    await expect(root).toHaveAttribute(`data-${attribute}`, value);
  }
  display = await openDisplay(page);
  await expect(display.getByRole("button", { name: "Large", exact: true })).toHaveAttribute("aria-pressed", "true");
  await display.getByRole("button", { name: "Reset defaults" }).click();
  for (const [attribute, value] of [["theme", "parchment"], ["font-size", "md"], ["font-family", "serif"], ["reading-layout", "paragraph"], ["verse-numbers", "show"]]) {
    await expect(root).toHaveAttribute(`data-${attribute}`, value);
  }
  await page.reload();
  await expect(root).toHaveAttribute("data-theme", "parchment");
  await expect(root).toHaveAttribute("data-reading-layout", "paragraph");
});

test("Display closes on Escape and outside click, restoring trigger focus", async ({ page }) => {
  await openReadDirectory(page);
  let display = await openDisplay(page);
  await page.keyboard.press("Escape");
  await expect(display).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Display", exact: true })).toBeFocused();
  display = await openDisplay(page);
  await page.getByRole("heading", { name: "Read Scripture", exact: true }).click();
  await expect(display).toHaveCount(0);
});

test("slash opens quick jump, respects typing, and Escape restores focus", async ({ page }) => {
  await openReadDirectory(page);
  const entry = page.getByRole("textbox", { name: "Jump to a passage or search Scripture" });
  await entry.fill("Psalm");
  await entry.press("/");
  await expect(entry).toHaveValue("Psalm/");
  const palette = page.getByRole("dialog", { name: "Quick jump", exact: true });
  await expect(palette).toHaveCount(0);
  await page.getByRole("heading", { name: "Read Scripture", exact: true }).click();
  await page.keyboard.press("/");
  await expect(palette).toBeVisible();
  await expect(palette).toHaveAttribute("aria-modal", "true");
  await expect(palette.getByRole("option")).toHaveCount(0);
  await expect(palette.getByText(/Try a passage/i)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(palette).toHaveCount(0);
  const jump = page.getByRole("button", { name: "Quick jump (Ctrl+K or /)", exact: true });
  await jump.click();
  await expect(palette.getByRole("combobox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(jump).toBeFocused();
});

test("palette resolves references, filters book prefixes, navigates by keyboard, and remembers locally", async ({ page }) => {
  // Chapter data is server-rendered; stub only the destination, as in shepherd-flows.
  await page.route("**/passage/1-corinthians/10?**", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Passage destination</title><h1>1 Corinthians 10:13</h1>" }));
  await openReadDirectory(page);
  await page.keyboard.press("/");
  const palette = page.getByRole("dialog", { name: "Quick jump", exact: true });
  const query = palette.getByRole("combobox");
  await query.fill("cor");
  await expect(palette.getByRole("option")).toHaveText(["Open 1 Corinthians 1", "Open 2 Corinthians 1"]);
  await query.fill("1 Cor 10:13");
  await expect(palette.getByRole("option")).toHaveText(["Open 1 Corinthians 10:13", "Compare 1 Corinthians 10:13", "Interlinear 1 Corinthians 10:13", "Study 1 Corinthians 10:13"]);
  await page.keyboard.press("ArrowDown");
  await expect(palette.getByRole("option").nth(1)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/passage\/1-corinthians\/10\?/);
  expect(new URL(page.url()).searchParams.get("ref")).toBe("1 Corinthians 10:13");
  await openReadDirectory(page);
  await page.keyboard.press("/");
  await expect(palette.getByRole("option").first()).toContainText("Open 1 Corinthians 10:13");
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "[]").length, recentKey)).toBe(1);
  await palette.getByRole("button", { name: "Clear recent jumps" }).click();
  await expect(palette.getByRole("option")).toHaveCount(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), recentKey)).toBeNull();
});

test("Ctrl+K and Cmd+K work from a textbox and keep focus inside the dialog", async ({ page }) => {
  await openReadDirectory(page);
  const entry = page.getByRole("textbox", { name: "Jump to a passage or search Scripture" });
  const palette = page.getByRole("dialog", { name: "Quick jump", exact: true });
  for (const shortcut of ["Control+k", "Meta+k"]) {
    await entry.focus();
    await page.keyboard.press(shortcut);
    await expect(palette).toBeVisible();
    await expect(palette.getByRole("combobox")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(palette.getByRole("button", { name: "Close", exact: true })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(palette.getByRole("combobox")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(entry).toBeFocused();
  }
});

test("keyword lookup stays local until chosen and runs the lexicon URL search", async ({ page }) => {
  const searches: string[] = [];
  await page.route("**/api/word-analytics?**", (route) => {
    const query = new URL(route.request().url()).searchParams.get("q")!;
    searches.push(query);
    const payload: LexiconSearchPayload = { query, language: "all", items: [], total: 0, page: 1, pageSize: 25, totalPages: 0 };
    return route.fulfill({ json: payload });
  });
  await openReadDirectory(page);
  await page.keyboard.press("/");
  const palette = page.getByRole("dialog", { name: "Quick jump", exact: true });
  await palette.getByRole("combobox").fill("shepherd");
  await expect(palette.getByRole("option")).toHaveCount(4);
  expect(searches).toEqual([]);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/word-analytics\?q=shepherd$/);
  await expect(page.getByRole("searchbox", { name: "Strong's number, original word, transliteration, or English meaning" })).toHaveValue("shepherd");
  await expect(page.getByText("No entries found.", { exact: false })).toBeVisible();
  expect(searches).toEqual(["shepherd"]);
});

test("malformed and unavailable localStorage never prevent reading controls", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openReadDirectory(page);
  await page.evaluate(([preferences, recent]) => {
    localStorage.setItem(preferences, "{bad json"); localStorage.setItem(recent, "{bad json");
  }, [preferencesKey, recentKey]);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "parchment");
  await page.evaluate(() => { Object.defineProperty(window, "localStorage", { configurable: true, get() { throw new Error("Storage denied"); } }); });
  const display = await openDisplay(page);
  await display.getByRole("button", { name: "Dark", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await display.getByRole("button", { name: "Reset defaults" }).click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog", { name: "Quick jump", exact: true })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Quick jump", exact: true }).getByRole("option")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("manifest serves Scripture-first standalone application metadata", async ({ request }) => {
  const response = await request.get("/manifest.webmanifest");
  expect(response.status()).toBe(200);
  expect(await response.json()).toMatchObject({ name: "ShepherdStudy", short_name: "ShepherdStudy", display: "standalone", start_url: "/", icons: [{ src: "/branding/shepherdstudy_small.png", type: "image/png" }] });
});

test("desktop Tools menu lists study tools and closes on Escape", async ({ page }) => {
  await openReadDirectory(page);
  const tools = page.getByRole("button", { name: "Tools", exact: true });
  await expect(tools).toHaveAttribute("aria-expanded", "false");
  await tools.click();
  await expect(tools).toHaveAttribute("aria-expanded", "true");
  for (const name of ["Search", "Compare", "Interlinear", "Lexicon"]) {
    await expect(page.getByRole("menuitem", { name, exact: true })).toBeVisible();
  }
  await page.keyboard.press("Escape");
  await expect(tools).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("menu")).toHaveCount(0);
});

test.describe("mobile reading controls", () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test("Jump, Display, existing navigation, and popovers fit without horizontal overflow", async ({ page }) => {
    await openReadDirectory(page);
    async function expectNoOverflow() {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    }
    await expectNoOverflow();
    await page.getByRole("button", { name: "Menu", exact: true }).click();
    for (const name of ["Read", "Study", "Search", "Explore", "Compare", "Interlinear"]) {
      await expect(page.getByRole("menuitem", { name, exact: true })).toBeVisible();
    }
    const display = await openDisplay(page);
    await display.getByRole("button", { name: "Dark", exact: true }).click();
    await expectNoOverflow();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Quick jump (Ctrl+K or /)", exact: true }).click();
    const palette = page.getByRole("dialog", { name: "Quick jump", exact: true });
    await expect(palette).toBeVisible();
    await palette.getByRole("combobox").fill("1 Cor 10:13");
    await expectNoOverflow();
  });
});
