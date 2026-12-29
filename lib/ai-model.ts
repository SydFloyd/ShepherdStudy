import { hasAiConfiguration, resolveAiProvider } from "@/lib/ai-provider";

export function getAiModel() {
  const provider = resolveAiProvider();
  const legacy = !hasAiConfiguration();
  const defaultModel = provider === "openrouter-zdr" ? "openai/gpt-4.1-mini" :
    provider === "local" ? "local-model" :
      provider === "openai-compatible" ? "default" : "gpt-4.1-mini";
  return process.env.AI_MODEL?.trim() ||
    (legacy ? process.env.OPENAI_MODEL?.trim() : undefined) || defaultModel;
}
