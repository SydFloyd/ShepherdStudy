import { expect, test } from "@playwright/test";

import type { CrossReferencesResponse } from "../../lib/cross-references-contract";

test("classic cross-references load from the bundled corpus and appear in the verse drawer", async ({ page, request }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/auth/session", (route) => route.fulfill({ json: {} }));
  await page.route("**/api/account", (route) => route.fulfill({ json: { account: { preferredLanguage: "eng" } } }));
  await page.route("**/api/bible/translations**", (route) => route.fulfill({ json: { translations: [], remoteAvailable: false } }));

  for (const [ref, target, votes, scripture] of [
    ["Genesis 1:1", "John 1:1-3", 390, "In the beginning was the Word"],
    ["John 3:16", "Romans 5:8", 1003, "Christ died for us"]
  ] as const) {
    const response = await request.get("/api/bible/crossrefs", { params: { ref, translation: "web", limit: 1 } });
    expect(response.ok()).toBe(true);
    const data = await response.json() as CrossReferencesResponse;
    expect(data).toMatchObject({
      reference: ref, total: 20, previewTranslation: "web",
      attribution: { source: "OpenBible.info", license: "CC-BY" },
      items: [{ reference: target, votes, text: expect.stringContaining(scripture) }]
    });
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/passage/genesis/1?translation=web");
  await page.getByRole("button", { name: /^Genesis 1:1:/ }).click();
  const notes = page.getByRole("tabpanel", { name: "Notes & Cross-References" });
  const classic = notes.getByRole("region", { name: "Classic Cross-References" });
  await expect(notes.getByRole("heading", { name: "Cross-reference", exact: true })).toBeVisible();
  await expect(classic.getByRole("link", { name: "OpenBible.info (CC-BY)" }))
    .toHaveAttribute("href", "https://www.openbible.info/labs/cross-references/");
  await expect(classic.getByRole("listitem")).toHaveCount(8);
  const first = classic.getByRole("listitem").first();
  await expect(first.getByRole("heading", { name: "John 1:1-3" })).toBeVisible();
  await expect(first).toContainText("In the beginning was the Word");
  for (const action of ["Read chapter", "Compare", "Interlinear", "Study"]) {
    await expect(first.getByRole("link", { name: action })).toBeVisible();
  }

  await classic.getByRole("button", { name: "Show all (20)" }).click();
  await expect(classic.getByRole("listitem")).toHaveCount(20);
  await classic.getByRole("button", { name: "Show fewer" }).click();
  await expect(classic.getByRole("listitem")).toHaveCount(8);
  await page.getByRole("tab", { name: "Related", exact: true }).click();
  await expect(page.getByRole("tabpanel", { name: "Related" })).toContainText("EmbeddingGemma 2");
  await expect(classic).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  await page.goto("/passage/john/3?translation=web");
  await page.getByRole("button", { name: /^John 3:16:/ }).click();
  await expect(classic.getByRole("link", { name: "OpenBible.info (CC-BY)" })).toBeVisible();
  await expect(classic.getByRole("listitem").first()).toContainText("Christ died for us");
  expect(errors).toEqual([]);
});
