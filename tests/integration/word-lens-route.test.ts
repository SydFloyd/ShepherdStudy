import { getLocalBibleVersion, toBibleSourceInfo, type BibleSourceInfo } from "@/lib/bible";
import type { WordLensResolvedContext } from "@/lib/word-lens-data";
import * as originalWordLens from "@/lib/original-word-lens";

const mocks = vi.hoisted(() => ({
  completion: vi.fn(), context: vi.fn(), quota: vi.fn(), lexicon: vi.fn(),
  session: vi.fn(), user: vi.fn(), activeUser: vi.fn(), model: vi.fn(), readCache: vi.fn(), writeCache: vi.fn(), alias: vi.fn(), usage: vi.fn()
}));
vi.mock("next-auth", () => ({ getServerSession: mocks.session }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/session-user", () => ({ resolveActiveUserId: mocks.activeUser }));
vi.mock("@/lib/quota", () => ({ consumeQuota: mocks.quota }));
vi.mock("@/lib/ai-provider", () => ({ createAiJsonCompletion: mocks.completion }));
vi.mock("@/lib/model-tier", () => ({ getAiModelForTier: mocks.model }));
vi.mock("@/lib/prisma", () => ({ prisma: { user: { findUnique: mocks.user }, bibleLexicon: { findMany: mocks.lexicon } } }));
vi.mock("@/lib/word-lens-data", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/word-lens-data")>(), resolveWordLensContext: mocks.context
}));
vi.mock("@/lib/word-lens-cache", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/word-lens-cache")>(),
  readWordLensCache: mocks.readCache, writeWordLensCache: mocks.writeCache, writeWordLensCacheAlias: mocks.alias
}));
vi.mock("@/lib/request-context", () => ({ getRequestId: async () => "word-lens-test" }));
vi.mock("@/lib/logger", () => ({ getRequestMeta: () => ({}), logEvent: vi.fn() }));
vi.mock("@/lib/sentry", () => ({ captureServerException: vi.fn() }));
vi.mock("@/lib/usage-tracking", () => ({ trackUsageSuccess: mocks.usage }));

import { POST as fullPost } from "@/app/api/word-lens/route";
import { POST as mapPost } from "@/app/api/word-lens/map/route";
import { BibleProviderError } from "@/lib/bible-provider-error";

function context(translation = "web"): WordLensResolvedContext {
  const originalSource = toBibleSourceInfo(getLocalBibleVersion("ugnt")!);
  const targetSource: BibleSourceInfo = {
    ...toBibleSourceInfo(getLocalBibleVersion("web")!), translation,
    provider: translation === "esv" ? "esv" : translation.startsWith("dbs:") ? "dbs" : "local"
  };
  return {
    reference: "John 1:1", chapterReference: "John 1", translation,
    translationName: "Test edition", targetSource, selectedVerse: { verse: 1, text: "In the beginning was the Word." },
    sourceTranslation: "ugnt", sourceTranslationName: "UGNT", originalSource, sourceText: "Ἐν ἀρχῇ λόγος",
    sourceWords: [
      { position: 1, text: "Ἐν", lemma: "ἐν", strong: "G1722", morph: "Gr,P,,,,,,," },
      { position: 2, text: "ἀρχῇ", lemma: "ἀρχή", strong: "G746", morph: "Gr,N,,,,,DFS," },
      { position: 3, text: "λόγος", lemma: "λόγος", strong: null, morph: null }
    ],
    notice: null, previousReference: null, nextReference: "John 1:2"
  };
}

const post = (handler: typeof fullPost, translation = "web", mode?: "lexical" | "ai") => handler(new Request("http://localhost/api/word-lens", {
  method: "POST", body: JSON.stringify({ reference: "John 1:1", translation, mode })
}));

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset());
  mocks.session.mockResolvedValue(null);
  mocks.activeUser.mockResolvedValue(null);
  mocks.model.mockReturnValue("tier-model");
  mocks.quota.mockResolvedValue({ allowed: true, tier: "ANONYMOUS" });
  mocks.context.mockImplementation(({ translation }: { translation: string }) => ({ ok: true, data: context(translation) }));
  mocks.readCache.mockResolvedValue(null);
  mocks.lexicon.mockResolvedValue([
    { strong: "G1722", lemma: "ἐν", translit: "en", kjvDef: "in; at", strongsDef: "in a place" },
    { strong: "G746", lemma: "ἀρχή", translit: "arche", kjvDef: "beginning; origin", strongsDef: "a beginning" }
  ]);
  mocks.completion.mockResolvedValue({ rows: [{ position: 1, aiTranslation: "In", note: "" }] });
});

describe("single-call Word Lens analysis", () => {
  it("preserves legacy fields and adds deterministic provenance and coverage to full and warmed map payloads", async () => {
    const response = await post(fullPost);
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(mocks.completion).toHaveBeenCalledTimes(1);
    expect(payload).toMatchObject({ reference: "John 1:1", chapterReference: "John 1", sourceTranslation: "ugnt", mode: "ai", cached: false });
    expect(payload.rows).toMatchObject([
      { position: 1, original: "Ἐν", aiTranslation: "In", glossSource: "ai_aligned", strongNormalized: "G1722", transliteration: expect.any(String), partOfSpeech: expect.any(String) },
      { position: 2, aiTranslation: "beginning", glossSource: "lexicon_fallback", note: "" },
      { position: 3, aiTranslation: "", glossSource: "unmapped" }
    ]);
    expect(payload.alignmentSummary).toEqual({ totalTokens: 3, aiAlignedCount: 1, lexiconFallbackCount: 1, unmappedCount: 1,
      matchedTargetTokens: 1, targetTokenCount: 5, targetMatchRatio: 0.2 });
    expect(mocks.writeCache.mock.calls.find(([input]) => input.kind === "map")?.[0].payload).toMatchObject({
      alignmentSummary: payload.alignmentSummary,
      rows: payload.rows.map(({ position, aiTranslation, glossSource }: { position: number; aiTranslation: string; glossSource: string }) => ({ position, aiTranslation, glossSource }))
    });
    expect(mocks.quota).toHaveBeenCalledWith(expect.objectContaining({ feature: "INTERLINEAR" }));
  });

  it.each([fullPost, mapPost])("passes multilingual edition metadata, lexical hints and the tier model", async (handler) => {
    const arabic = context("dbs:ARABIC");
    arabic.targetSource = { ...arabic.targetSource, languageName: "Arabic", languageIso: "arb", direction: "rtl" };
    arabic.selectedVerse.text = "في البدء كان الكلمة";
    mocks.context.mockResolvedValue({ ok: true, data: arabic });
    const response = await post(handler, "dbs:ARABIC");
    expect(response.status).toBe(200);
    const request = mocks.completion.mock.calls[0][0];
    expect(request.model).toBe("tier-model");
    expect(JSON.parse(request.messages[1].content)).toMatchObject({
      targetLanguageName: "Arabic", targetLanguageIso: "arb", targetDirection: "rtl",
      targetVerseText: arabic.selectedVerse.text,
      words: [{ position: 1, lexiconHint: "in" }, { position: 2, lexiconHint: "beginning" }, { position: 3, lexiconHint: "" }]
    });
  });

  it.each([fullPost, mapPost])("returns useful lexical rows with explicit provenance when AI fails", async (handler) => {
    mocks.completion.mockRejectedValue(new Error("AI offline"));
    const response = await post(handler);
    expect(response.status).toBe(200);
    expect(mocks.completion).toHaveBeenCalledTimes(1);
    const payload = await response.json();
    expect(payload.rows.map((row: { aiTranslation: string; glossSource: string }) => [row.aiTranslation, row.glossSource])).toEqual([
      ["in", "lexicon_fallback"], ["beginning", "lexicon_fallback"], ["", "unmapped"]
    ]);
    expect(payload.alignmentSummary).toMatchObject({ aiAlignedCount: 0, lexiconFallbackCount: 2, unmappedCount: 1, targetMatchRatio: 0 });
    expect(JSON.stringify(payload)).not.toContain("AI offline");
  });

  it("drops invalid AI positions before filtering notes and strips grammar noise", async () => {
    mocks.completion.mockResolvedValue({ rows: [
      { position: 1, aiTranslation: "In", note: "This preposition has a particular grammatical case." },
      { position: 100, aiTranslation: "invalid", note: "The sense can mean an entirely different idea." },
      { position: 2, aiTranslation: "beginning", note: "The sense can mean an origin or starting point." },
      { position: 3, aiTranslation: "Word", note: "This title can mean more than ordinary speech." }
    ] });
    const payload = await (await post(fullPost)).json();
    expect(payload.rows.map((row: { note: string }) => row.note)).toEqual(["", "The sense can mean an origin or starting point.", ""]);
  });

  it.each([fullPost, mapPost])("rejects duplicate alignments instead of silently overwriting source positions", async (handler) => {
    mocks.completion.mockResolvedValue({ rows: [
      { position: 1, aiTranslation: "In" }, { position: 1, aiTranslation: "conflict" },
      { position: 2, aiTranslation: "N/A" }, { position: 44, aiTranslation: "invalid" }
    ] });
    const payload = await (await post(handler)).json();
    expect(payload.rows).toHaveLength(3);
    expect(payload.alignmentSummary).toMatchObject({ aiAlignedCount: 0, lexiconFallbackCount: 2 });
  });
});

describe.each([["full", fullPost], ["map", mapPost]] as const)("%s route ESV caching and quotas", (_kind, handler) => {
  it("strips ESV verse text from every cache write and hydrates cache hits through the provider", async () => {
    const first = await post(handler, "esv");
    const payload = await first.json();
    expect(payload.selectedVerse.text).toBe(context().selectedVerse.text);
    expect(mocks.writeCache).toHaveBeenCalled();
    for (const [input] of mocks.writeCache.mock.calls) {
      expect(input.payload.selectedVerse.text).toBe("");
      expect(input.promptVersion).toBe("word-lens-v8");
    }
    mocks.readCache.mockResolvedValue({ ...payload, selectedVerse: { verse: 1, text: "" } });
    mocks.context.mockClear();
    mocks.completion.mockClear();
    const cachedResponse = await post(handler, "esv");
    expect(cachedResponse.status).toBe(200);
    expect(await cachedResponse.json()).toMatchObject({ cached: true, selectedVerse: payload.selectedVerse, alignmentSummary: payload.alignmentSummary });
    expect(mocks.context).toHaveBeenCalledTimes(1);
    expect(mocks.completion).not.toHaveBeenCalled();
    expect(mocks.quota).toHaveBeenCalledTimes(2);
  });

  it("hydrates canonical cache hits too, preserving new fields without another AI call", async () => {
    const payload = await (await post(handler, "esv")).json();
    mocks.readCache.mockResolvedValueOnce(null).mockResolvedValueOnce({ ...payload, selectedVerse: { verse: 1, text: "" } });
    mocks.completion.mockClear();
    const cached = await (await post(handler, "esv")).json();
    expect(cached).toMatchObject({ cached: true, selectedVerse: payload.selectedVerse, rows: payload.rows });
    expect(mocks.completion).not.toHaveBeenCalled();
    expect(mocks.alias).toHaveBeenCalled();
  });

  it("does not serve a cached ESV result if live provider hydration fails", async () => {
    const payload = await (await post(handler, "esv")).json();
    mocks.readCache.mockResolvedValue({ ...payload, selectedVerse: { verse: 1, text: "" } });
    mocks.context.mockRejectedValue(new BibleProviderError("Provider unavailable", "esv", "unavailable"));
    expect((await post(handler, "esv")).status).toBe(503);
  });

  it("enforces quota before any cache read, provider fetch, or AI call", async () => {
    mocks.quota.mockResolvedValue({ allowed: false, reason: "daily_limit", retryAfterSeconds: 60 });
    const response = await post(handler, "esv");
    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("60");
    expect(mocks.readCache).not.toHaveBeenCalled();
    expect(mocks.context).not.toHaveBeenCalled();
    expect(mocks.completion).not.toHaveBeenCalled();
  });
});


describe("zero-AI lexical interlinear", () => {
  it("succeeds without quota, AI generation or cache writes, even when the AI allowance is exhausted", async () => {
    const generate = vi.spyOn(originalWordLens, "generateWordLensAnalysis");
    mocks.quota.mockResolvedValue({ allowed: false, reason: "daily_limit" });
    const response = await post(fullPost, "web", "lexical");
    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload).toMatchObject({ mode: "lexical", cached: false, alignmentSummary: { aiAlignedCount: 0, lexiconFallbackCount: 2 } });
    expect(payload.rows.map((row: { note: string }) => row.note)).toEqual(["", "", ""]);
    expect(mocks.quota).not.toHaveBeenCalled();
    expect(mocks.completion).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
    expect(mocks.writeCache).not.toHaveBeenCalled();
    generate.mockRestore();
  });

  it.each(["request", "canonical"])("serves an existing %s AI cache entry free of quota", async (kind) => {
    const warmed = await (await post(fullPost)).json();
    mocks.quota.mockClear(); mocks.completion.mockClear(); mocks.context.mockClear();
    if (kind === "request") mocks.readCache.mockResolvedValue(warmed);
    else mocks.readCache.mockResolvedValueOnce(null).mockResolvedValueOnce(warmed);
    const payload = await (await post(fullPost, "web", "lexical")).json();
    expect(payload).toMatchObject({ mode: "ai", cached: true, rows: warmed.rows });
    expect(mocks.quota).not.toHaveBeenCalled();
    expect(mocks.completion).not.toHaveBeenCalled();
    if (kind === "request") expect(mocks.context).not.toHaveBeenCalled();
  });

  it("checks the authenticated user's tier model as well as the anonymous model", async () => {
    const warmed = await (await post(fullPost)).json();
    mocks.session.mockResolvedValue({ user: { id: "paid-reader" } });
    mocks.activeUser.mockResolvedValue("paid-reader");
    mocks.user.mockResolvedValue({ accountTier: "PAID" });
    mocks.model.mockImplementation((tier) => tier === "PAID" ? "paid-model" : "anonymous-model");
    mocks.readCache.mockResolvedValueOnce(null).mockResolvedValueOnce(warmed);
    mocks.quota.mockClear(); mocks.completion.mockClear(); mocks.context.mockClear();
    expect(await (await post(fullPost, "web", "lexical")).json()).toMatchObject({ mode: "ai", cached: true });
    expect(mocks.model).toHaveBeenCalledWith("ANONYMOUS");
    expect(mocks.model).toHaveBeenCalledWith("PAID");
    expect(mocks.readCache.mock.calls.at(-1)?.[0].cacheKey).not.toBe(mocks.readCache.mock.calls.at(-2)?.[0].cacheKey);
    expect(mocks.quota).not.toHaveBeenCalled(); expect(mocks.completion).not.toHaveBeenCalled(); expect(mocks.context).not.toHaveBeenCalled();
  });

  it("hydrates cached ESV text through the provider without consuming AI allowance", async () => {
    const warmed = await (await post(fullPost, "esv")).json();
    mocks.readCache.mockResolvedValue({ ...warmed, selectedVerse: { verse: 1, text: "" } });
    mocks.quota.mockClear(); mocks.completion.mockClear(); mocks.context.mockClear();
    const payload = await (await post(fullPost, "esv", "lexical")).json();
    expect(payload).toMatchObject({ mode: "ai", cached: true, selectedVerse: warmed.selectedVerse });
    expect(mocks.context).toHaveBeenCalledTimes(1);
    expect(mocks.quota).not.toHaveBeenCalled(); expect(mocks.completion).not.toHaveBeenCalled();
  });

  it("does not label an AI fallback-only cache entry as AI-aligned", async () => {
    const lexical = await (await post(fullPost, "web", "lexical")).json();
    mocks.readCache.mockResolvedValue(lexical);
    expect(await (await post(fullPost, "web", "lexical")).json()).toMatchObject({ mode: "lexical", cached: false });
    expect(mocks.quota).not.toHaveBeenCalled(); expect(mocks.completion).not.toHaveBeenCalled();
  });

  it("retains AI quota enforcement when mode is explicitly ai", async () => {
    mocks.quota.mockResolvedValue({ allowed: false, reason: "daily_limit", retryAfterSeconds: 60 });
    expect((await post(fullPost, "web", "ai")).status).toBe(429);
    expect(mocks.quota).toHaveBeenCalledTimes(1);
    expect(mocks.readCache).not.toHaveBeenCalled();
  });
});
