import { resolvedPassage } from "../helpers/scripture-fixtures";

const mocks = vi.hoisted(() => ({
  complete: vi.fn(), resolve: vi.fn(), user: vi.fn(), persist: vi.fn(), count: vi.fn()
}));
vi.mock("next-auth", () => ({ getServerSession: vi.fn(async () => null) }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/ai-provider", () => ({ createAiJsonCompletion: mocks.complete }));
vi.mock("@/lib/model-tier", () => ({ getAiModelForTier: () => "existing-private-model" }));
vi.mock("@/lib/bible-provider", () => ({ resolvePassageFromBible: mocks.resolve }));
vi.mock("@/lib/bible-catalog", async () => {
  const { getLocalBibleVersion, toBibleSourceInfo } = await import("@/lib/bible");
  return { getBibleVersion: async (id: string) => getLocalBibleVersion(id) ?? (id === "esv" ? {
    value: "esv", ...toBibleSourceInfo(getLocalBibleVersion("web")!), provider: "esv", title: "ESV"
  } : null) };
});
vi.mock("@/lib/quota", () => ({ consumeQuota: vi.fn(async () => ({ allowed: true, tier: "ANONYMOUS" })) }));
vi.mock("@/lib/session-user", () => ({ resolveActiveUserId: mocks.user }));
vi.mock("@/lib/study-history", () => ({ persistStudyTurn: mocks.persist }));
vi.mock("@/lib/usage-tracking", () => ({ trackUsageSuccess: vi.fn(async () => {}) }));
vi.mock("@/lib/request-context", () => ({ getRequestId: vi.fn(async () => "grounding-request") }));
vi.mock("@/lib/logger", () => ({ getRequestMeta: () => ({}), logEvent: vi.fn() }));
vi.mock("@/lib/sentry", () => ({ captureServerException: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: { bibleVerse: { count: mocks.count } } }));

import { POST } from "@/app/api/study/route";
import { getGroundedStudyCandidates } from "@/lib/knowledge-tree";
import { studyResponsePayloadSchema } from "@/lib/persistence-schemas";
import { parseScriptureReference } from "@/lib/scripture";

function post(body: Record<string, unknown>) {
  return POST(new Request("http://localhost/api/study", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ translation: "web", ...body })
  }));
}

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset());
  mocks.user.mockResolvedValue(null);
  mocks.count.mockResolvedValue(879);
  // These may be outside retrieved candidates: grounding must preserve canonical coverage.
  mocks.complete.mockResolvedValue({ answer: "Read prayerfully and practice faithful obedience.", recommendations: [
    { reference: "John 3:16" }, { reference: "Genesis 1:1" }, { reference: "Romans 8:1" }
  ] });
  mocks.resolve.mockImplementation(async ({ reference, translation }: { reference: string; translation: string }) => {
    const parsed = parseScriptureReference(reference)!;
    return { ...resolvedPassage(translation), parsed, resolvedReference: reference, resolvedBook: parsed.book,
      chapterReference: `${parsed.book} ${parsed.chapter}` };
  });
  mocks.persist.mockResolvedValue({ id: "thread-1", title: "Prayer", archivedAt: null, updatedAt: "2026-12-07T00:00:00.000Z" });
});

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
