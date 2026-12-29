import { getAiModel } from "@/lib/ai-model";

beforeEach(() => {
  ["AI_PROVIDER", "AI_BASE_URL", "AI_API_KEY", "AI_MODEL", "AI_ZDR_REQUIRED", "AI_JSON_MODE", "AI_ALLOW_PRIVATE_HTTP", "AI_TIMEOUT_MS", "OPENAI_MODEL"].forEach((name) => vi.stubEnv(name, ""));
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("AI model selection", () => {
  it("supports legacy configuration and prefers the configured AI model", () => {
    vi.stubEnv("OPENAI_MODEL", "legacy-model");
    expect(getAiModel()).toBe("legacy-model");
    vi.stubEnv("AI_MODEL", "new-model");
    expect(getAiModel()).toBe("new-model");
  });

  it.each([
    ["openai", "gpt-4.1-mini"],
    ["openrouter-zdr", "openai/gpt-4.1-mini"],
    ["local", "local-model"],
    ["openai-compatible", "default"]
  ])("uses a provider-appropriate default for %s without a legacy model leak", (provider, model) => {
    vi.stubEnv("AI_PROVIDER", provider);
    vi.stubEnv("OPENAI_MODEL", "legacy-standard");
    expect(getAiModel()).toBe(model);
  });

  it("selects defaults from an inferred provider and trims model IDs", () => {
    vi.stubEnv("AI_BASE_URL", "https://openrouter.ai/api/v1");
    expect(getAiModel()).toBe("openai/gpt-4.1-mini");
    vi.stubEnv("AI_MODEL", "  publisher/model  ");
    expect(getAiModel()).toBe("publisher/model");
  });
});
