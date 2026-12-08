import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import type { StudyResponsePayload } from "../../lib/study-contract";

const question = "How can I grow in prayer?";
const relatedNeighborhoods = [{ id: "prayer", label: "Prayer and Trust", keywords: ["prayer"] }];
const topicalMeta = {
  mode: "prompt_only",
  modeName: "Topical Discovery",
  assistantBehaviorName: "Topical Scout",
  passages: [],
  relatedNeighborhoods
} as const;

const response: StudyResponsePayload = {
  ...topicalMeta,
  answer: 'Jesus teaches us to pray with trust.\nBegin with "Our Father."',
  context: "",
  relevance: "",
  passage: null,
  passages: [],
  recommendations: [{ reference: "Matthew 6:9", translation: "dbs:ENGNASB", preview: "Pray, then, in this way." }],
  saved: false
};

declare global {
  interface Window {
    studyStream?: {
      accept: string | null;
      streamed: boolean;
      aborted: boolean;
      send: (chunk: string, finish?: boolean) => void;
    };
  }
}

async function installStudyStream(page: Page) {
  // Keep the real browser reader and decoder. Supply chunks on demand because
  // Playwright route.fulfill buffers its response before delivering it.
  await page.addInitScript(() => {
    const fetch = window.fetch.bind(window);
    const encoder = new TextEncoder();
    window.fetch = async (input, init) => {
      if (input !== "/api/study") return fetch(input, init);
      let closed = false;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          const stream = {
            accept: new Headers(init?.headers).get("accept"),
            streamed: JSON.parse(String(init?.body)).stream === true,
            aborted: false,
            send(chunk: string, finish = false) {
              controller.enqueue(encoder.encode(chunk));
              if (finish) {
                closed = true;
                controller.close();
              }
            }
          };
          window.studyStream = stream;
          init?.signal?.addEventListener("abort", () => {
            stream.aborted = true;
            if (!closed) controller.error(init.signal?.reason);
          }, { once: true });
        },
        cancel() { closed = true; }
      });
      return new Response(body, { headers: { "Content-Type": "text/event-stream; charset=utf-8" } });
    };
  });
}

async function sendStudyEvent(page: Page, event: string, data: unknown, finish = false) {
  const frame = `event: ${event}\r\ndata: ${JSON.stringify(data)}\r\n\r\n`;
  await page.evaluate(({ frame, finish }) => {
    window.studyStream!.send(frame.slice(0, -3));
    window.studyStream!.send(frame.slice(-3), finish);
  }, { frame, finish });
}

async function submitStudy(page: Page, prompt = question) {
  const composer = page.getByPlaceholder("Enter a verse, verses, or question");
  await composer.fill(prompt);
  await page.getByRole("button", { name: "Send study request" }).click();
  return composer;
}

test("posts a topical query immediately and renders progressive plain text through completion", async ({ page }) => {
  const pageErrors: Error[] = [];
  page.on("pageerror", (error) => pageErrors.push(error));
  await installStudyStream(page);
  await page.goto("/study");
  await submitStudy(page);

  const userBubble = page.locator(".studyUserBubble").getByText(question);
  const assistant = page.locator(".assistantPanel");
  await expect(userBubble).toBeInViewport();
  await expect(page.getByText("Finding relevant Scripture…")).toBeVisible();
  await expect(assistant.getByRole("status")).toHaveText("Thinking and checking Scripture…");
  await expect(assistant.getByRole("button", { name: "Stop" })).toBeVisible();
  expect(await page.evaluate(() => window.studyStream?.accept)).toBe("text/event-stream, application/json");
  expect(await page.evaluate(() => window.studyStream?.streamed)).toBe(true);

  await sendStudyEvent(page, "meta", topicalMeta);
  const neighborhood = page.getByRole("link", { name: "Prayer and Trust" });
  await expect(neighborhood).toHaveAttribute("href", "/explore?node=prayer");
  await sendStudyEvent(page, "delta", { text: "Jesus teaches us to pray" });
  await expect(assistant.locator(".studyAssistantText")).toHaveText("Jesus teaches us to pray");
  await expect(assistant.getByRole("status")).toHaveText("Writing response…");
  await expect(assistant.locator(".studyStreamingCursor")).toBeAttached();
  await expect(userBubble).toBeVisible();

  await sendStudyEvent(page, "delta", { text: ' with trust.\nBegin with "Our Father."' });
  await expect(assistant.locator(".studyAssistantText")).toHaveText(response.answer);
  await expect(assistant).not.toContainText(/\{"|"text"|"recommendations"/);
  await expect(page.getByText("Recommended verses (1)")).toHaveCount(0);

  const anchor = {
    origin: "anchor", reference: "Luke 11:1", chapterReference: "Luke 11", translation: "web",
    translationName: "WEB", verses: [{ verse: 1, paragraph: 1, text: "Lord, teach us to pray.", notes: [] }],
    chapterPath: "/read/web/luke/11"
  } as const;
  await sendStudyEvent(page, "done", { ...response, passage: anchor, passages: [anchor] }, true);
  await expect(assistant.getByRole("button", { name: "Stop" })).toHaveCount(0);
  await expect(assistant.locator(".studyStreamingCursor")).toHaveCount(0);
  await expect(assistant.locator(".studyAssistantText")).toHaveText(response.answer);
  await expect(page.getByRole("heading", { name: "Luke 11:1" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Matthew 6:9" })).toBeVisible();
  await expect(neighborhood).toBeVisible();
  await expect(userBubble).toBeVisible();
  expect(pageErrors).toEqual([]);
});

test("restores the composer and shows an alert after a mid-stream error", async ({ page }) => {
  await installStudyStream(page);
  await page.goto("/study");
  const composer = await submitStudy(page);
  await sendStudyEvent(page, "meta", topicalMeta);
  await sendStudyEvent(page, "delta", { text: "Partial guidance" });
  await expect(page.getByText("Partial guidance")).toBeVisible();
  await sendStudyEvent(page, "error", { error: "AI study service is temporarily unavailable.", status: 502 }, true);

  await expect(page.getByRole("alert").filter({ hasText: "Study request failed (502)" })).toBeVisible();
  await expect(composer).toBeEditable();
  await expect(composer).toHaveValue(question);
  await expect(page.getByText("Partial guidance")).toHaveCount(0);
});

test("Stop aborts the active stream and returns the question to the composer", async ({ page }) => {
  await installStudyStream(page);
  await page.goto("/study");
  const composer = await submitStudy(page);
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(composer).toHaveValue(question);
  await expect(composer).toBeEditable();
  expect(await page.evaluate(() => window.studyStream?.aborted)).toBe(true);
  await expect(page.locator(".studyComposer [role=alert]")).toHaveCount(0);
});

test("restores the query when the stream closes before a done event", async ({ page }) => {
  await installStudyStream(page);
  await page.goto("/study");
  const composer = await submitStudy(page);
  await sendStudyEvent(page, "delta", { text: "Partial answer" }, true);
  await expect(composer).toHaveValue(question);
  await expect(page.locator(".studyComposer [role=alert]")).toHaveText("Unable to complete the study request. Please try again.");
  await expect(page.locator(".studyAssistantText")).toHaveCount(0);
});

test("commits an ordinary JSON response from the Study API", async ({ page }) => {
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => { finish = resolve; });
  await page.route("**/api/study", async (route) => {
    await pending;
    await route.fulfill({ json: response });
  });
  await page.goto("/study");
  const composer = await submitStudy(page);
  try {
    await expect(page.locator(".studyUserBubble").getByText(question)).toBeInViewport();
    await expect(page.getByText("Thinking and checking Scripture…")).toBeVisible();
    await expect(composer).toHaveValue("");
  } finally {
    finish();
  }
  await expect(page.locator(".assistantPanel .studyAssistantText")).toHaveText(response.answer);
  await expect(page.getByRole("button", { name: "Matthew 6:9" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Stop" })).toHaveCount(0);
});

const loadingPages = [
  { path: "/search", api: "**/api/bible/search?*", input: "#bible-search", button: "Search", query: "good shepherd", status: "Searching Scripture for" },
  { path: "/compare", api: "**/api/verse-compare", input: "#compare-reference", button: "Compare", query: "Luke 11:1", status: "Comparing" },
  { path: "/word-lens", api: "**/api/word-lens", input: 'input[aria-label="Verse reference"]', button: "Analyze", query: "John 1:14", status: "Loading interlinear for" },
  { path: "/word-analytics", api: "**/api/word-analytics?*", input: "#lexicon-query", button: "Search", query: "mercy", status: "Loading lexicon for" }
] as const;

for (const { path, api, input, button, query, status } of loadingPages) {
  test(`${path} keeps the submitted query in the field and loading status`, async ({ page }) => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => { finish = resolve; });
    await page.route(api, async (route) => {
      const request = route.request();
      const params = new URL(request.url()).searchParams;
      const submitted = request.method() === "POST" ? request.postDataJSON().reference : params.get("q");
      if (submitted === query) await pending;
      await route.fulfill({ status: 503, json: { error: "Test fixture response" } });
    });

    await page.goto(path);
    const field = page.locator(input);
    try {
      if (path === "/compare" || path === "/word-lens") {
        await expect(page.getByText("Test fixture response")).toBeVisible();
      }
      await expect(field).toBeEditable();
      await field.fill(query);
      await page.getByRole("button", { name: button, exact: true }).click();
      await expect(page.getByRole("status").filter({ hasText: `${status} “${query}”` })).toBeVisible();
      await expect(field).toHaveValue(query);
    } finally {
      finish();
    }
  });
}
