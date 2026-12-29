import { expect, test } from "@playwright/test";

test("security policy and reduced API surface", async ({ request }) => {
  const read = await request.get("/read");
  expect(read.ok()).toBe(true);
  const policy = read.headers()["content-security-policy-report-only"];
  expect(policy).toContain("default-src 'self'");
  expect(policy).toContain("frame-src 'none'");
  expect(policy).toContain("report-uri /api/csp-report");

  const report = await request.post("/api/csp-report", {
    headers: { "Content-Type": "application/csp-report" },
    data: {
      "csp-report": {
        "document-uri": "http://127.0.0.1:3000/read?private=value",
        "blocked-uri": "inline",
        "effective-directive": "script-src",
        disposition: "report"
      }
    }
  });
  expect(report.status()).toBe(204);

  const cleanup = await request.get("/api/maintenance/cleanup");
  expect(cleanup.status()).toBe(401);

  const metrics = await request.get("/api/metrics/usage");
  expect(metrics.status()).toBe(401);
});

test("study page smoke flow", async ({ page }) => {
  const requests: Array<{ history: Array<{ role: string; content: string }> }> = [];
  await page.route("**/api/study", async (route) => {
    requests.push(route.request().postDataJSON());
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        mode: "prompt_only",
        modeName: "Topical Discovery",
        assistantBehaviorName: "Topical Scout",
        answer: "Sample study answer",
        context: "Sample context",
        relevance: "Sample relevance",
        passage: null,
        recommendations: [
          {
            reference: "Psalm 23:1",
            reason: "Comfort",
            application: "Trust",
            confidence: 0.9
          }
        ]
      })
    });
  });

  await page.goto("/study");
  await page
    .getByPlaceholder("Enter a verse, verses, or question")
    .fill("Where is comfort in scripture?");
  await page.getByRole("button", { name: "Send study request" }).click();

  await expect(page.getByText("Sample study answer")).toBeVisible();
  await expect(page.getByRole("button", { name: "Psalm 23:1" })).toBeVisible();
  expect(requests[0].history).toEqual([]);

  const composer = page.getByPlaceholder("Enter a verse, verses, or question");
  const send = page.getByRole("button", { name: "Send study request" });
  await composer.fill("What should I read next?");
  await send.click();
  await expect(page.getByText("Sample study answer")).toHaveCount(2);
  expect(requests[1].history).toEqual([
    { role: "user", content: expect.stringContaining("Where is comfort in scripture?") },
    { role: "assistant", content: expect.stringContaining("Sample study answer") }
  ]);

  await page.getByRole("button", { name: "Start a new study" }).click();
  await expect(page.getByText("Sample study answer")).toHaveCount(0);
  await composer.fill("How should I pray?");
  await send.click();
  await expect(page.getByText("Sample study answer")).toBeVisible();
  expect(requests[2].history).toEqual([]);
  await page.reload();
  await expect(composer).toBeEditable();
  await expect(page.getByText("Sample study answer")).toHaveCount(0);
});
