import { z } from "zod";

const mocks = vi.hoisted(() => ({ create: vi.fn(), client: vi.fn() }));
vi.mock("openai", () => ({
  default: class {
    constructor(options: unknown) { mocks.client(options); }
    chat = { completions: { create: mocks.create } };
  }
}));

import {
  createAiJsonCompletion,
  createAiJsonStreamCompletion,
  extractJsonObject,
  getAiPrivacyPosture,
  resolveAiProvider
} from "@/lib/ai-provider";
import { generateMemorizationRecommendations } from "@/lib/memorization-recommendations";
import { generateStudyRecommendations } from "@/lib/openai";
import {
  generateWordLensInterlinearMap,
  generateWordLensMorphology,
  generateWordLensNotes,
  generateWordLensTransliterations
} from "@/lib/original-word-lens";

const envKeys = [
  "AI_PROVIDER", "AI_BASE_URL", "AI_API_KEY", "AI_MODEL", "AI_PAID_MODEL",
  "AI_ZDR_REQUIRED", "AI_JSON_MODE", "AI_ALLOW_PRIVATE_HTTP", "AI_TIMEOUT_MS",
  "OPENAI_API_KEY", "OPENAI_MODEL", "OPENAI_PAID_MODEL", "OPENAI_ORGANIZATION",
  "OPENAI_PROJECT", "OPENAI_BASE_URL", "OPENAI_ORG_ID", "OPENAI_PROJECT_ID"
];
const schema = z.object({ answer: z.string() });
const input = { schema, model: "test-model", messages: [{ role: "user" as const, content: "Study this passage" }] };
function completion(content = '{"answer":"Read Scripture prayerfully."}') {
  return { choices: [{ message: { content } }] };
}

async function* streamCompletion(...parts: string[]) {
  yield { choices: [] };
  for (const content of parts) yield { choices: [{ delta: { content } }] };
}

beforeEach(() => {
  envKeys.forEach((name) => vi.stubEnv(name, ""));
  vi.stubEnv("NODE_ENV", "test");
  mocks.create.mockReset().mockResolvedValue(completion());
});
afterEach(() => vi.unstubAllEnvs());

describe("provider resolution", () => {
  it.each(["openrouter-zdr", "local", "openai-compatible", "openai"] as const)("supports explicit %s", (provider) => {
    vi.stubEnv("AI_PROVIDER", provider);
    expect(resolveAiProvider()).toBe(provider);
  });

  it.each([
    ["https://openrouter.ai/api/v1", "openrouter-zdr"],
    ["https://eu.openrouter.ai/api/v1", "openrouter-zdr"],
    ["http://localhost:11434/v1", "local"],
    ["http://127.0.0.1:8000/v1", "local"],
    ["http://[::1]:8000/v1", "local"],
    ["http://10.0.0.5:8000/v1", "local"],
    ["http://172.16.0.1:8000/v1", "local"],
    ["http://172.31.255.255:8000/v1", "local"],
    ["http://192.168.1.50:8000/v1", "local"],
    ["https://api.example.com/v1", "openai-compatible"],
    ["http://127.attacker.example.com/v1", "openai-compatible"],
    ["https://openrouter.ai.example.com/v1", "openai-compatible"],
    ["https://172.32.0.1/v1", "openai-compatible"]
  ])("infers %s as %s", (baseUrl, provider) => {
    vi.stubEnv("AI_BASE_URL", baseUrl);
    expect(resolveAiProvider()).toBe(provider);
  });

  it("uses legacy OpenAI only without AI settings", async () => {
    vi.stubEnv("OPENAI_API_KEY", "legacy-secret");
    vi.stubEnv("OPENAI_ORGANIZATION", "legacy-org");
    vi.stubEnv("OPENAI_PROJECT", "legacy-project");
    expect(resolveAiProvider()).toBe("openai");
    await createAiJsonCompletion(input);
    expect(mocks.client).toHaveBeenCalledWith(expect.objectContaining({
      apiKey: "legacy-secret", organization: "legacy-org", project: "legacy-project",
      baseURL: "https://api.openai.com/v1", timeout: 25000
    }));
  });

  it("never forwards legacy credentials/SDK env defaults to a configured endpoint", async () => {
    vi.stubEnv("AI_BASE_URL", "http://127.0.0.1:8000/v1");
    vi.stubEnv("OPENAI_API_KEY", "legacy-secret");
    vi.stubEnv("OPENAI_ORGANIZATION", "legacy-org");
    vi.stubEnv("OPENAI_PROJECT", "legacy-project");
    vi.stubEnv("OPENAI_BASE_URL", "https://wrong.example.com/v1");
    vi.stubEnv("OPENAI_ORG_ID", "implicit-org");
    vi.stubEnv("OPENAI_PROJECT_ID", "implicit-project");
    await createAiJsonCompletion(input);
    expect(mocks.client).toHaveBeenCalledWith(expect.objectContaining({
      apiKey: "local-no-key", organization: null, project: null,
      baseURL: "http://127.0.0.1:8000/v1"
    }));
  });

  it("requires a new key for nonlocal AI configurations even with a legacy key", async () => {
    vi.stubEnv("OPENAI_API_KEY", "legacy-secret");
    vi.stubEnv("AI_PROVIDER", "openrouter-zdr");
    await expect(createAiJsonCompletion(input)).rejects.toThrow("AI_API_KEY");
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("accepts an optional local key and configurable timeout", async () => {
    vi.stubEnv("AI_PROVIDER", "local");
    vi.stubEnv("AI_API_KEY", "private-key");
    vi.stubEnv("AI_TIMEOUT_MS", "45000");
    await createAiJsonCompletion(input);
    expect(mocks.client).toHaveBeenCalledWith(expect.objectContaining({
      apiKey: "private-key", timeout: 45000, baseURL: "http://localhost:11434/v1"
    }));
  });
});

describe("configuration and URL safety", () => {
  beforeEach(() => vi.stubEnv("AI_API_KEY", "provider-key"));

  it.each(["http://192.168.1.50:8000/v1", "http://api.example.com/v1", "http://127.attacker.example.com/v1"])("requires production HTTPS for %s", async (url) => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("AI_BASE_URL", url);
    await expect(createAiJsonCompletion(input)).rejects.toThrow("requires HTTPS");
    expect(mocks.create).not.toHaveBeenCalled();
    vi.stubEnv("AI_ALLOW_PRIVATE_HTTP", "true");
    await expect(createAiJsonCompletion(input)).resolves.toEqual({ answer: "Read Scripture prayerfully." });
  });

  it.each(["http://localhost:8000/v1", "http://127.0.0.1:8000/v1", "http://[::1]:8000/v1", "https://api.example.com/v1"])("allows %s in production", async (url) => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("AI_BASE_URL", url);
    await createAiJsonCompletion(input);
    expect(mocks.create).toHaveBeenCalledOnce();
  });

  it("allows development HTTP without an override", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("AI_BASE_URL", "http://192.168.1.50:8000/v1");
    await createAiJsonCompletion(input);
    expect(mocks.create).toHaveBeenCalledOnce();
  });

  it.each(["not-a-url", "ftp://example.com/v1", "https://user:secret@example.com/v1", "https://example.com/v1?key=secret", "https://example.com/v1#secret"])("rejects invalid/credential-bearing URLs without echoing them", async (url) => {
    vi.stubEnv("AI_BASE_URL", url);
    const error = await createAiJsonCompletion(input).catch((value: Error) => value);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).not.toContain(url);
    expect((error as Error).message).not.toContain("secret");
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it.each([
    ["AI_PROVIDER", "invalid-provider", "AI_PROVIDER"],
    ["AI_JSON_MODE", "invalid-mode", "AI_JSON_MODE"],
    ["AI_TIMEOUT_MS", "NaN", "AI_TIMEOUT_MS"],
    ["AI_TIMEOUT_MS", "0", "AI_TIMEOUT_MS"],
    ["AI_TIMEOUT_MS", "-20", "AI_TIMEOUT_MS"],
    ["AI_TIMEOUT_MS", "2.5", "AI_TIMEOUT_MS"]
  ])("rejects %s=%s", async (key, value, message) => {
    vi.stubEnv(key, value);
    await expect(createAiJsonCompletion(input)).rejects.toThrow(message);
  });

  it("requires a generic base URL and rejects mislabeled OpenRouter endpoints", async () => {
    vi.stubEnv("AI_PROVIDER", "openai-compatible");
    await expect(createAiJsonCompletion(input)).rejects.toThrow("AI_BASE_URL is required");
    vi.stubEnv("AI_PROVIDER", "openrouter-zdr");
    vi.stubEnv("AI_BASE_URL", "https://unrelated.example.com/v1");
    await expect(createAiJsonCompletion(input)).rejects.toThrow("requires an OpenRouter");
  });
});

describe("OpenRouter privacy routing", () => {
  beforeEach(() => vi.stubEnv("AI_API_KEY", "router-key"));

  it.each(["true", "false", ""])("enforces ZDR in provider mode even when AI_ZDR_REQUIRED=%s", async (required) => {
    vi.stubEnv("AI_PROVIDER", "openrouter-zdr");
    vi.stubEnv("AI_ZDR_REQUIRED", required);
    await createAiJsonCompletion(input);
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({
      provider: { data_collection: "deny", zdr: true }, response_format: { type: "json_object" }
    }));
    expect(mocks.client).toHaveBeenCalledWith(expect.objectContaining({
      baseURL: "https://openrouter.ai/api/v1",
      defaultHeaders: { "HTTP-Referer": "https://shepstudy.com", "X-Title": "ShepherdStudy" }
    }));
  });

  it("enforces ZDR when required on an explicitly compatible OpenRouter base", async () => {
    vi.stubEnv("AI_PROVIDER", "openai-compatible");
    vi.stubEnv("AI_BASE_URL", "https://openrouter.ai/api/v1");
    vi.stubEnv("AI_ZDR_REQUIRED", "true");
    await createAiJsonCompletion(input);
    expect(mocks.create.mock.calls[0][0].provider).toEqual({ data_collection: "deny", zdr: true });
    expect(mocks.client.mock.calls[0][0].defaultHeaders).toEqual({ "HTTP-Referer": "https://shepstudy.com", "X-Title": "ShepherdStudy" });
  });

  it("does not send router metadata to other services", async () => {
    vi.stubEnv("AI_BASE_URL", "https://inference.example.com/v1");
    vi.stubEnv("AI_ZDR_REQUIRED", "true");
    await createAiJsonCompletion(input);
    expect(mocks.create.mock.calls[0][0]).not.toHaveProperty("provider");
    expect(mocks.client.mock.calls[0][0]).not.toHaveProperty("defaultHeaders");
  });
});

describe("JSON extraction", () => {
  it.each([
    '{"answer":"hello"}',
    '```json\n{"answer":"hello"}\n```',
    '```\n{"answer":"hello"}\n```',
    'Here is the result:\n{"answer":"hello"}\nI hope this helps. {trailing prose}',
    'Result: {"answer":"hello", "nested":{"quoted":"a } brace and \\"quote\\""}} End.'
  ])("parses clean, fenced and prose-wrapped JSON", (raw) => {
    expect(extractJsonObject(raw)).toMatchObject({ answer: "hello" });
  });

  it.each(["", "not JSON", '{"answer":', '{"answer": invalid}', 'Result: {"answer":"hello"']) ("rejects invalid JSON", (raw) => {
    expect(() => extractJsonObject(raw)).toThrow();
  });
});

describe("JSON completion compatibility", () => {
  beforeEach(() => {
    vi.stubEnv("AI_PROVIDER", "openrouter-zdr");
    vi.stubEnv("AI_API_KEY", "router-key");
  });

  it("retries once without response_format while retaining privacy constraints", async () => {
    mocks.create.mockRejectedValueOnce({ status: 400, message: "response_format is not supported" })
      .mockResolvedValueOnce(completion('Here is JSON: ```json\n{"answer":"Try prayer."}\n```'));
    await expect(createAiJsonCompletion(input)).resolves.toEqual({ answer: "Try prayer." });
    expect(mocks.create).toHaveBeenCalledTimes(2);
    const first = mocks.create.mock.calls[0][0];
    const second = mocks.create.mock.calls[1][0];
    expect(first.response_format).toEqual({ type: "json_object" });
    const { response_format: format, ...rest } = first;
    expect(format).toBeDefined();
    expect(second).toEqual(rest);
    expect(second.provider).toEqual({ data_collection: "deny", zdr: true });
    expect(second.messages[0].content).toContain("valid JSON object");
  });

  it("recognizes nested unsupported-parameter errors", async () => {
    mocks.create.mockRejectedValueOnce({ status: 400, error: { param: "response_format", message: "Unknown parameter" } });
    await createAiJsonCompletion(input);
    expect(mocks.create).toHaveBeenCalledTimes(2);
  });

  it("does not retry strict json_object mode", async () => {
    vi.stubEnv("AI_JSON_MODE", "json_object");
    const error = { status: 400, message: "Unsupported response_format" };
    mocks.create.mockRejectedValue(error);
    await expect(createAiJsonCompletion(input)).rejects.toEqual(error);
    expect(mocks.create).toHaveBeenCalledOnce();
  });

  it("omits response_format in prompt_only mode", async () => {
    vi.stubEnv("AI_JSON_MODE", "prompt_only");
    await createAiJsonCompletion(input);
    expect(mocks.create.mock.calls[0][0]).not.toHaveProperty("response_format");
  });

  it.each([
    { status: 400, message: "Invalid model" },
    { status: 400, message: "response_format schema is invalid" },
    { status: 401, message: "Unsupported response_format" },
    { status: 404, message: "No endpoints found matching data policy" },
    { status: 422, message: "ZDR unavailable" },
    { status: 429, message: "Rate limit" },
    { status: 503, message: "Service unavailable" }
  ])("does not relax requests for unrelated errors: $status $message", async (error) => {
    mocks.create.mockRejectedValue(error);
    await expect(createAiJsonCompletion(input)).rejects.toEqual(error);
    expect(mocks.create).toHaveBeenCalledOnce();
  });

  it("does not retry a failed format fallback again", async () => {
    mocks.create.mockRejectedValue({ status: 400, message: "Unsupported response_format" });
    await expect(createAiJsonCompletion(input)).rejects.toHaveProperty("status", 400);
    expect(mocks.create).toHaveBeenCalledTimes(2);
  });

  it.each(['{"answer":123}', 'not JSON', '']) ("validates model output and rejects invalid/empty results", async (content) => {
    mocks.create.mockResolvedValue(completion(content));
    await expect(createAiJsonCompletion(input)).rejects.toThrow();
    expect(mocks.create).toHaveBeenCalledOnce();
  });
});

describe("streaming JSON completion", () => {
  it("delivers decoded field deltas while retaining OpenRouter's headers, timeout and privacy routing", async () => {
    vi.stubEnv("AI_PROVIDER", "openrouter-zdr");
    vi.stubEnv("AI_API_KEY", "router-key");
    vi.stubEnv("AI_TIMEOUT_MS", "12345");
    const onFieldDelta = vi.fn();
    const { signal } = new AbortController();
    mocks.create.mockResolvedValue((async function* () {
      yield* streamCompletion('{"nested":{"answer":"hidden"},"answer":"Read ');
      expect(onFieldDelta).toHaveBeenCalledWith("Read ");
      yield* streamCompletion('Scripture.\\nPray.","recommendations":[{"reference":"John 3:16"}]}');
    })());

    await expect(createAiJsonStreamCompletion({ ...input, streamField: "answer", onFieldDelta, signal }))
      .resolves.toEqual({ answer: "Read Scripture.\nPray." });
    expect(onFieldDelta.mock.calls).toEqual([["Read "], ["Scripture.\nPray."]]);
    expect(mocks.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      stream: true,
      provider: { data_collection: "deny", zdr: true },
      response_format: { type: "json_object" }
    }), { signal });
    expect(mocks.client).toHaveBeenLastCalledWith(expect.objectContaining({
      baseURL: "https://openrouter.ai/api/v1",
      timeout: 12345,
      defaultHeaders: { "HTTP-Referer": "https://shepstudy.com", "X-Title": "ShepherdStudy" }
    }));
  });

  it.each(["openrouter-zdr", "local"])("retries %s once in prompt-only mode without changing provider settings", async (provider) => {
    vi.stubEnv("AI_PROVIDER", provider);
    vi.stubEnv("AI_API_KEY", "provider-key");
    mocks.create.mockRejectedValueOnce({ status: 400, message: "response_format is not supported" })
      .mockResolvedValueOnce(streamCompletion('```json\n{"answer":"Read prayerfully."}\n```'));
    const onFieldDelta = vi.fn();
    const { signal } = new AbortController();

    await expect(createAiJsonStreamCompletion({ ...input, streamField: "answer", onFieldDelta, signal }))
      .resolves.toEqual({ answer: "Read prayerfully." });
    expect(onFieldDelta).toHaveBeenCalledExactlyOnceWith("Read prayerfully.");
    expect(mocks.create).toHaveBeenCalledTimes(2);
    const [{ response_format, ...request }] = mocks.create.mock.calls[0];
    expect(response_format).toEqual({ type: "json_object" });
    expect(mocks.create.mock.calls[1]).toEqual([request, { signal }]);
    expect(request.stream).toBe(true);
    expect(request.provider).toEqual(provider === "openrouter-zdr" ? { data_collection: "deny", zdr: true } : undefined);
  });

  it("aborts ongoing generation even if the SDK ends its iterator normally", async () => {
    vi.stubEnv("OPENAI_API_KEY", "legacy-key");
    const controller = new AbortController();
    const onFieldDelta = vi.fn(() => controller.abort());
    mocks.create.mockResolvedValue((async function* () {
      yield* streamCompletion('{"answer":"First part');
      if (!controller.signal.aborted) yield* streamCompletion(' last part"}');
    })());

    await expect(createAiJsonStreamCompletion({ ...input, streamField: "answer", onFieldDelta, signal: controller.signal }))
      .rejects.toMatchObject({ name: "AbortError" });
    expect(onFieldDelta).toHaveBeenCalledExactlyOnceWith("First part");
    expect(mocks.create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ stream: true }), { signal: controller.signal });

    mocks.create.mockClear();
    await expect(createAiJsonStreamCompletion({ ...input, signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("never retries the generation after receiving streamed content", async () => {
    vi.stubEnv("OPENAI_API_KEY", "legacy-key");
    const error = { status: 400, message: "response_format is not supported" };
    mocks.create.mockResolvedValue((async function* () {
      yield* streamCompletion('{"answer":"Partial answer');
      throw error;
    })());
    const onFieldDelta = vi.fn();
    await expect(createAiJsonStreamCompletion({ ...input, streamField: "answer", onFieldDelta })).rejects.toEqual(error);
    expect(onFieldDelta).toHaveBeenCalledExactlyOnceWith("Partial answer");
    expect(mocks.create).toHaveBeenCalledOnce();
  });

  it("validates the completed object without retrying an invalid stream", async () => {
    vi.stubEnv("OPENAI_API_KEY", "legacy-key");
    mocks.create.mockResolvedValue(streamCompletion('{"answer":', '3}'));
    await expect(createAiJsonStreamCompletion(input)).rejects.toBeInstanceOf(z.ZodError);
    expect(mocks.create).toHaveBeenCalledOnce();
  });
});

describe("privacy posture", () => {
  it("returns only non-secret metadata", () => {
    vi.stubEnv("AI_PROVIDER", "local");
    vi.stubEnv("AI_BASE_URL", "http://192.168.1.50:8000/v1");
    vi.stubEnv("AI_API_KEY", "private-provider-secret");
    vi.stubEnv("AI_ZDR_REQUIRED", "true");
    const posture = getAiPrivacyPosture();
    expect(posture).toEqual({ provider: "local", zeroDataRetention: true, noTraining: true, selfHosted: true });
    expect(JSON.stringify(posture)).not.toMatch(/secret|192\.168|http|apiKey|baseURL/);
  });

  it("does not mistake self-hosting or legacy OpenAI for verified ZDR", () => {
    vi.stubEnv("OPENAI_API_KEY", "legacy-key");
    expect(getAiPrivacyPosture()).toEqual({ provider: "openai", zeroDataRetention: false, noTraining: false, selfHosted: false });
    vi.stubEnv("AI_PROVIDER", "local");
    expect(getAiPrivacyPosture()).toEqual({ provider: "local", zeroDataRetention: false, noTraining: false, selfHosted: true });
  });

  it("reports OpenRouter's enforced policy without requiring a key for metadata", () => {
    vi.stubEnv("AI_PROVIDER", "openrouter-zdr");
    expect(getAiPrivacyPosture()).toEqual({ provider: "openrouter-zdr", zeroDataRetention: true, noTraining: true, selfHosted: false });
  });
});

describe("AI caller regression coverage", () => {
  beforeEach(() => {
    vi.stubEnv("AI_PROVIDER", "local");
    vi.stubEnv("AI_MODEL", "homelab-standard");
    vi.stubEnv("AI_PAID_MODEL", "homelab-paid");
  });

  it("keeps study history continuity and recommendation cleanup with wrapped JSON", async () => {
    mocks.create.mockResolvedValue(completion(`JSON result: ${JSON.stringify({
      answer: "Read these passages prayerfully.\nRecommendations:\nPsalm 23:1",
      recommendations: [{ reference: "John 3:16" }, { reference: "Romans 8:1" }, { reference: "Ephesians 2:8" }]
    })}`));
    const result = await generateStudyRecommendations({
      mode: "prompt_only", prompt: "How can I trust God?", tier: "PAID",
      history: [{ role: "assistant", content: "Return to Scripture." }]
    });
    expect(result.answer).toBe("Read these passages prayerfully.");
    expect(result.recommendations).toContainEqual({ reference: "Psalms 23:1" });
    const request = mocks.create.mock.calls[0][0];
    expect(request.model).toBe("homelab-paid");
    expect(request.messages).toContainEqual({ role: "assistant", content: "Return to Scripture." });
    expect(request.messages.at(-1).content).toContain("How can I trust God?");
  });

  it("applies the same cleanup and canonical deduplication after streaming a study answer", async () => {
    mocks.create.mockResolvedValue(streamCompletion(
      '{"answer":"Read prayerfully.',
      '\\nRecommendations:\\nPsalm 23:1","recommendations":[{"reference":"Psalms 23:1"},',
      '{"reference":"John 3:16"},{"reference":"Romans 8:1"}]}'
    ));
    const onAnswerDelta = vi.fn();
    const result = await generateStudyRecommendations({ mode: "prompt_only", prompt: "How can I trust God?", onAnswerDelta });
    expect(onAnswerDelta).toHaveBeenNthCalledWith(1, "Read prayerfully.");
    expect(result).toEqual({ answer: "Read prayerfully.", recommendations: [
      { reference: "Psalms 23:1" }, { reference: "John 3:16" }, { reference: "Romans 8:1" }
    ] });
    expect(mocks.create).toHaveBeenCalledOnce();
  });

  it("sends only saved references and translation for memorization inference", async () => {
    const recommendations = [
      { reference: "John 3:16", reason: "Remember the gospel." },
      { reference: "Psalm 23:1", reason: "Trust the Lord." },
      { reference: "Romans 8:1", reason: "Rest in Christ." }
    ];
    mocks.create.mockResolvedValue(completion(JSON.stringify({ recommendations })));
    const requestInput = {
      savedReferences: ["Philippians 4:6"], translation: "web", tier: "FREE" as const,
      email: "private-account@example.com", userId: "private-user-id", recallAnswer: "private-written-recall"
    };
    expect(await generateMemorizationRecommendations(requestInput)).toEqual({ model: "homelab-standard", recommendations });
    const sent = JSON.stringify(mocks.create.mock.calls[0][0]);
    expect(sent).toContain("Philippians 4:6");
    expect(sent).toContain("WEB");
    expect(sent).not.toMatch(/private-account|private-user-id|private-written-recall/);
  });

  it("keeps all Word Lens helpers on the shared provider and filters invalid rows", async () => {
    const words = [{ position: 1, text: "λόγος", lemma: null, strong: null, morph: null }];
    const base = { reference: "John 1:1", sourceTranslationName: "UGNT", words };
    const context = { ...base, sourceVerseText: "λόγος", targetTranslationName: "WEB", targetVerseText: "Word" };
    mocks.create.mockResolvedValue(completion('```json\n{"rows":[{"position":1,"transliteration":"logos"},{"position":-1}]}\n```'));
    expect(await generateWordLensTransliterations(base)).toEqual([{ position: 1, transliteration: "logos" }]);
    expect(mocks.create.mock.calls[0][0].model).toBe("homelab-standard");
    mocks.create.mockResolvedValue(completion('{"rows":[{"position":1,"aiTranslation":"Word"}]}'));
    expect(await generateWordLensInterlinearMap(context)).toEqual([{ position: 1, aiTranslation: "Word" }]);
    mocks.create.mockResolvedValue(completion('{"rows":[{"position":1,"note":"A lexical note."}]}'));
    expect(await generateWordLensNotes(context)).toEqual([{ position: 1, note: "A lexical note." }]);
    mocks.create.mockResolvedValue(completion('{"rows":[{"position":1,"partOfSpeech":"noun"}]}'));
    expect(await generateWordLensMorphology({ ...base, model: "homelab-paid" })).toEqual([
      { position: 1, partOfSpeech: "noun", type: "", gender: "", number: "", state: "", long: "" }
    ]);
    expect(mocks.create.mock.calls.at(-1)?.[0].model).toBe("homelab-paid");
  });
});
