import { getAiModelForTier, getOpenAIModelForTier } from "@/lib/model-tier";

beforeEach(() => {
  ["AI_PROVIDER", "AI_BASE_URL", "AI_API_KEY", "AI_MODEL", "AI_PAID_MODEL", "AI_ZDR_REQUIRED", "AI_JSON_MODE", "AI_ALLOW_PRIVATE_HTTP", "AI_TIMEOUT_MS", "OPENAI_MODEL", "OPENAI_PAID_MODEL"].forEach((name) => vi.stubEnv(name, ""));
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("tier model selection", () => {
  it("keeps anonymous and free traffic on the standard model", () => {
    vi.stubEnv("OPENAI_MODEL", "standard-model");
    vi.stubEnv("OPENAI_PAID_MODEL", "paid-model");

    expect(getOpenAIModelForTier("ANONYMOUS")).toBe("standard-model");
    expect(getOpenAIModelForTier("FREE")).toBe("standard-model");
  });

  it("uses the configured paid model without inventing a default upgrade", () => {
    vi.stubEnv("OPENAI_MODEL", "standard-model");
    vi.stubEnv("OPENAI_PAID_MODEL", "paid-model");
    expect(getOpenAIModelForTier("PAID")).toBe("paid-model");

    vi.stubEnv("OPENAI_PAID_MODEL", "");
    expect(getOpenAIModelForTier("PAID")).toBe("standard-model");
  });

  it("prefers AI models and keeps the wrapper compatible", () => {
    vi.stubEnv("AI_MODEL", "new-standard");
    vi.stubEnv("AI_PAID_MODEL", "new-paid");
    vi.stubEnv("OPENAI_MODEL", "old-standard");
    vi.stubEnv("OPENAI_PAID_MODEL", "old-paid");
    expect(getAiModelForTier("ANONYMOUS")).toBe("new-standard");
    expect(getAiModelForTier("FREE")).toBe("new-standard");
    expect(getAiModelForTier("PAID")).toBe("new-paid");
    expect(getOpenAIModelForTier("PAID")).toBe("new-paid");
    vi.stubEnv("AI_PAID_MODEL", "  ");
    expect(getAiModelForTier("PAID")).toBe("new-standard");
  });

  it.each([
    ["openai", "gpt-4.1-mini"],
    ["openrouter-zdr", "openai/gpt-4.1-mini"],
    ["local", "local-model"],
    ["openai-compatible", "default"]
  ])("uses a provider-appropriate default for %s without a legacy model leak", (provider, model) => {
    vi.stubEnv("AI_PROVIDER", provider);
    vi.stubEnv("OPENAI_MODEL", "legacy-standard");
    vi.stubEnv("OPENAI_PAID_MODEL", "legacy-paid");
    expect(getAiModelForTier("FREE")).toBe(model);
    expect(getAiModelForTier("PAID")).toBe(model);
  });

  it("selects defaults from an inferred provider and trims model IDs", () => {
    vi.stubEnv("AI_BASE_URL", "https://openrouter.ai/api/v1");
    expect(getAiModelForTier("FREE")).toBe("openai/gpt-4.1-mini");
    vi.stubEnv("AI_MODEL", "  publisher/model  ");
    expect(getAiModelForTier("FREE")).toBe("publisher/model");
  });
});
