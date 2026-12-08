const mocks = vi.hoisted(() => ({ completion: vi.fn(), model: vi.fn(() => "tier-model") }));
vi.mock("@/lib/ai-provider", () => ({ createAiJsonCompletion: mocks.completion }));
vi.mock("@/lib/model-tier", () => ({ getAiModelForTier: mocks.model }));

import { generateWordLensAnalysis, generateWordLensInterlinearMap } from "@/lib/original-word-lens";

const input = {
  reference: "John 1:1", sourceTranslationName: "UGNT", sourceVerseText: "λόγος",
  targetTranslationName: "Arabic edition", targetVerseText: "الْكَلِمَةُ",
  targetLanguageName: "Arabic", targetLanguageIso: "arb", targetDirection: "rtl" as const,
  words: [{ position: 1, text: "λόγος", lemma: "λόγος", strong: "G3056", morph: "Gr,N,,,,,NMS,", lexiconHint: "word" }]
};

beforeEach(() => mocks.completion.mockReset());

it("generates glosses and optional notes in exactly one provider call with language metadata and lexical hints", async () => {
  mocks.completion.mockResolvedValue({ rows: [
    { position: 1, aiTranslation: "الْكَلِمَةُ", note: "A title with a broader sense than speech alone." },
    { position: "invalid", aiTranslation: "discard" }
  ] });
  expect(await generateWordLensAnalysis(input)).toEqual([
    { position: 1, aiTranslation: "الْكَلِمَةُ", note: "A title with a broader sense than speech alone." }
  ]);
  expect(mocks.completion).toHaveBeenCalledTimes(1);
  const request = mocks.completion.mock.calls[0][0];
  expect(request.model).toBe("tier-model");
  expect(mocks.model).toHaveBeenCalledWith("ANONYMOUS");
  expect(JSON.parse(request.messages[1].content)).toMatchObject(input);
  expect(request.messages[0].content).toContain("Never explain grammar");
});

it("keeps the map-only API compatible while forwarding language metadata and the selected tier model", async () => {
  mocks.completion.mockResolvedValue({ rows: [{ position: 1, aiTranslation: "الكلمة" }] });
  expect(await generateWordLensInterlinearMap({ ...input, model: "paid-model" })).toEqual([{ position: 1, aiTranslation: "الكلمة" }]);
  expect(mocks.completion).toHaveBeenCalledTimes(1);
  expect(mocks.completion.mock.calls[0][0]).toMatchObject({ model: "paid-model" });
  expect(JSON.parse(mocks.completion.mock.calls[0][0].messages[1].content)).toMatchObject(input);
});

it("defaults an omitted nuance note without losing the alignment", async () => {
  mocks.completion.mockResolvedValue({ rows: [{ position: 1, aiTranslation: "Word" }] });
  expect(await generateWordLensAnalysis(input)).toEqual([{ position: 1, aiTranslation: "Word", note: "" }]);
});
