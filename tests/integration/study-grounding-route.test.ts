import { resolvedPassage } from "../helpers/scripture-fixtures";

const mocks = vi.hoisted(() => ({
  complete: vi.fn(), stream: vi.fn(), resolve: vi.fn(), user: vi.fn(),
  persist: vi.fn(), count: vi.fn(), quota: vi.fn(), track: vi.fn()
}));
vi.mock("next-auth", () => ({ getServerSession: vi.fn(async () => null) }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/ai-provider", () => ({ createAiJsonCompletion: mocks.complete, createAiJsonStreamCompletion: mocks.stream }));
vi.mock("@/lib/model-tier", () => ({ getAiModelForTier: () => "existing-private-model" }));
vi.mock("@/lib/bible-provider", () => ({ resolvePassageFromBible: mocks.resolve }));
vi.mock("@/lib/bible-catalog", async () => {
  const { getLocalBibleVersion, toBibleSourceInfo } = await import("@/lib/bible");
  return { getBibleVersion: async (id: string) => getLocalBibleVersion(id) ?? (id === "esv" ? {
    value: "esv", ...toBibleSourceInfo(getLocalBibleVersion("web")!), provider: "esv", title: "ESV"
  } : null) };
});
vi.mock("@/lib/quota", () => ({ consumeQuota: mocks.quota }));
vi.mock("@/lib/session-user", () => ({ resolveActiveUserId: mocks.user }));
vi.mock("@/lib/study-history", () => ({ persistStudyTurn: mocks.persist }));
vi.mock("@/lib/usage-tracking", () => ({ trackUsageSuccess: mocks.track }));
vi.mock("@/lib/request-context", () => ({ getRequestId: vi.fn(async () => "grounding-request") }));
vi.mock("@/lib/logger", () => ({ getRequestMeta: () => ({}), logEvent: vi.fn() }));
vi.mock("@/lib/sentry", () => ({ captureServerException: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { bibleVerse: { count: mocks.count } } }));

import { POST } from "@/app/api/study/route";
import { createSseEventParser } from "@/lib/ai-json-stream";
import { getGroundedStudyCandidates } from "@/lib/knowledge-tree";
import { studyResponsePayloadSchema } from "@/lib/persistence-schemas";
import { parseScriptureReference } from "@/lib/scripture";

function post(body: Record<string, unknown>, signal?: AbortSignal) {
  return POST(new Request("http://localhost/api/study", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ translation: "web", ...body }), signal
  }));
}

const aiResult = {
  answer: "Read prayerfully and practice faithful obedience.",
  recommendations: [{ reference: "John 3:16" }, { reference: "Genesis 1:1" }, { reference: "Romans 8:1" }]
};

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset());
  mocks.user.mockResolvedValue(null);
  mocks.count.mockResolvedValue(879);
  mocks.quota.mockResolvedValue({ allowed: true, tier: "ANONYMOUS" });
  // These may be outside retrieved candidates: grounding must preserve canonical coverage.
  mocks.complete.mockResolvedValue(aiResult);
  mocks.stream.mockResolvedValue(aiResult);
  mocks.resolve.mockImplementation(async ({ reference, translation }: { reference: string; translation: string }) => {
    const parsed = parseScriptureReference(reference)!;
    return { ...resolvedPassage(translation), parsed, resolvedReference: reference, resolvedBook: parsed.book,
      chapterReference: `${parsed.book} ${parsed.chapter}` };
  });
  mocks.persist.mockResolvedValue({ id: "thread-1", title: "Prayer", archivedAt: null, updatedAt: "2026-12-07T00:00:00.000Z" });
});

function readEvents() {
  const events: Array<{ event: string; data: unknown }> = [];
  const parser = createSseEventParser(({ event, data }) => events.push({ event, data: JSON.parse(data) }));
  return { events, push: parser.push };
}

describe("grounded topical study HTTP flow", () => {
  it.each([
    { prompt: "How should I pray? prayer mercy", mode: "prompt_only" },
    { prompt: "How should I pray? prayer mercy", passage: "John 3:16", mode: "passage_and_prompt" }
  ])("grounds $mode through the existing provider interface and keeps legacy response fields", async ({ mode, ...body }) => {
    const expected = getGroundedStudyCandidates(body.prompt);
    const response = await post(body);
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload).toMatchObject({ mode, answer: expect.any(String), context: "", relevance: "", passage: expect.any(Object),
      passages: expect.any(Array), recommendations: expect.any(Array), saved: false, relatedNeighborhoods: expected.neighborhoods });
    const request = mocks.complete.mock.calls[0][0];
    expect(request.model).toBe("existing-private-model");
    expect(request.messages.at(-1).content).toContain(JSON.stringify(expected));
    expect(request.messages.at(-1).content).toContain("or go beyond them");
    expect(request.messages[0].content).toContain("never doctrinal authority");
    expect(request.messages[0].content).toContain("canonical English");
    expect(payload.recommendations.map((item: { reference: string }) => item.reference)).toEqual(["Genesis 1:1", "Romans 8:1"]);
  });

  it("skips grounding for passage-only and reference-only prompts", async () => {
    for (const body of [{ passage: "John 3:16" }, { prompt: "John 3:16" }]) {
      const response = await post(body);
      expect(response.status).toBe(200);
      const payload = await response.json();
      expect(payload.mode).toBe("passage_only");
      expect(payload).not.toHaveProperty("relatedNeighborhoods");
      expect(mocks.complete.mock.calls.at(-1)![0].messages.at(-1).content).not.toContain("Verified candidate passages");
    }
  });

  it("allows unmatched topical prompts without forcing any candidate references", async () => {
    const response = await post({ prompt: "zzzxqv" });
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.relatedNeighborhoods).toEqual([]);
    expect(payload.recommendations).toHaveLength(2);
  });

  it("persists optional neighborhood metadata in a loadable saved response", async () => {
    mocks.user.mockResolvedValue("user-1");
    const response = await post({ prompt: "prayer" });
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload.saved).toBe(true);
    const savedResponse = mocks.persist.mock.calls[0][0].response;
    expect(savedResponse.relatedNeighborhoods).toEqual(payload.relatedNeighborhoods);
    expect(studyResponsePayloadSchema.safeParse(savedResponse).success).toBe(true);
  });

  it("continues applying the real Crossway budget to ESV study text", async () => {
    mocks.count.mockResolvedValue(1);
    const response = await post({ prompt: "prayer", passage: "John 3:16", translation: "esv" });
    expect(response.status).toBe(400);
    expect((await response.json()).provider).toBe("esv");
    expect(mocks.complete).not.toHaveBeenCalled();
  });
});

describe("streaming study HTTP flow", () => {
  it("sends grounded metadata and answer deltas before finalizing the same JSON payload", async () => {
    const prompt = "How should I pray? prayer mercy";
    let finish!: (result: typeof aiResult) => void;
    const completion = new Promise<typeof aiResult>((resolve) => { finish = resolve; });
    mocks.user.mockResolvedValue("user-1");
    mocks.stream.mockImplementation(({ onFieldDelta }: { onFieldDelta: (text: string) => void }) => {
      onFieldDelta("Read prayerfully");
      onFieldDelta(" and practice faithful obedience.");
      return completion;
    });
    const response = await post({ prompt, stream: true });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("no-cache, no-transform");
    expect(response.headers.get("x-accel-buffering")).toBe("no");
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    const { events, push } = readEvents();
    for (let index = 0; index < 3; index += 1) {
      const { value } = await reader.read();
      push(decoder.decode(value, { stream: true }));
    }
    const grounded = getGroundedStudyCandidates(prompt);
    expect(events).toEqual([
      { event: "meta", data: {
        mode: "prompt_only", modeName: "Topical Discovery", assistantBehaviorName: "Topical Scout",
        passages: [], relatedNeighborhoods: grounded.neighborhoods
      } },
      { event: "delta", data: { text: "Read prayerfully" } },
      { event: "delta", data: { text: " and practice faithful obedience." } }
    ]);
    expect(mocks.stream.mock.calls[0][0].messages.at(-1).content).toContain(JSON.stringify(grounded));
    expect(mocks.stream.mock.calls[0][0].streamField).toBe("answer");
    expect(mocks.complete).not.toHaveBeenCalled();
    expect(mocks.persist).not.toHaveBeenCalled();
    expect(mocks.track).not.toHaveBeenCalled();

    finish(aiResult);
    push(decoder.decode((await reader.read()).value));
    expect((await reader.read()).done).toBe(true);
    expect(mocks.persist).toHaveBeenCalledOnce();
    expect(mocks.track).toHaveBeenCalledOnce();
    const legacy = await post({ prompt, stream: false });
    expect(legacy.headers.get("content-type")).toContain("application/json");
    expect(events[3]).toEqual({ event: "done", data: await legacy.json() });
    expect(events[3].data).toMatchObject({
      passage: { origin: "anchor", reference: "John 3:16" },
      recommendations: [{ reference: "Genesis 1:1" }, { reference: "Romans 8:1" }],
      saved: true
    });
  });

  it("includes resolved input Scripture in meta before generation finishes", async () => {
    const response = await post({ passage: "John 3:16", stream: true });
    const { events, push } = readEvents();
    push(await response.text());
    expect(events[0]).toMatchObject({ event: "meta", data: {
      mode: "passage_only", passages: [{ reference: "John 3:16", origin: "input" }]
    } });
    expect(events[1].event).toBe("done");
  });

  it("maps a mid-stream upstream error without persisting a partial turn", async () => {
    mocks.user.mockResolvedValue("user-1");
    mocks.stream.mockImplementation(async ({ onFieldDelta }: { onFieldDelta: (text: string) => void }) => {
      onFieldDelta("Partial answer");
      throw { status: 422, message: "No endpoints found matching data policy" };
    });
    const response = await post({ prompt: "prayer", stream: true });
    const { events, push } = readEvents();
    push(await response.text());
    expect(response.status).toBe(200);
    expect(events.map(({ event }) => event)).toEqual(["meta", "delta", "error"]);
    expect(events[2].data).toEqual({ error: expect.stringContaining("required privacy policy"), status: 503 });
    expect(mocks.persist).not.toHaveBeenCalled();
    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("keeps input, quota, reference and ESV budget failures as preflight JSON errors", async () => {
    mocks.quota.mockResolvedValueOnce({ allowed: false, reason: "daily_limit", retryAfterSeconds: 30 });
    const quota = await post({ prompt: "prayer", stream: true });
    expect(quota.status).toBe(429);
    expect(quota.headers.get("content-type")).toContain("application/json");
    expect(quota.headers.get("retry-after")).toBe("30");

    mocks.resolve.mockResolvedValueOnce({ ok: false, reason: "invalid_reference", message: "Invalid passage." });
    mocks.count.mockResolvedValue(1);
    for (const input of [{}, { passage: "bad reference" }, { passage: "John 3:16", translation: "esv" }]) {
      const response = await post({ ...input, stream: true });
      expect(response.status).toBe(400);
      expect(response.headers.get("content-type")).toContain("application/json");
      expect(await response.json()).toHaveProperty("error");
    }
    expect(mocks.stream).not.toHaveBeenCalled();
  });

  it("maps a Scripture display budget error after generation to an SSE error", async () => {
    mocks.count.mockResolvedValue(1);
    const response = await post({ prompt: "prayer", translation: "esv", stream: true });
    const { events, push } = readEvents();
    push(await response.text());
    expect(events.map(({ event }) => event)).toEqual(["meta", "error"]);
    expect(events[1].data).toEqual({ error: expect.stringContaining("ESV selection"), status: 400 });
    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("cancels upstream generation when the request is aborted", async () => {
    const request = new AbortController();
    const upstreamAborted = vi.fn();
    mocks.stream.mockImplementation(({ signal }: { signal: AbortSignal }) => new Promise((_, reject) => {
      signal.addEventListener("abort", () => {
        upstreamAborted();
        reject(signal.reason);
      }, { once: true });
    }));
    const response = await post({ prompt: "prayer", stream: true }, request.signal);
    request.abort();
    const { events, push } = readEvents();
    push(await response.text());
    expect(events.map(({ event }) => event)).toEqual(["meta"]);
    expect(upstreamAborted).toHaveBeenCalledOnce();
    expect(mocks.persist).not.toHaveBeenCalled();
    expect(mocks.track).not.toHaveBeenCalled();
  });
});
