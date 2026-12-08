import type { QuotaTier } from "@/lib/quota";
import { hasAiConfiguration, resolveAiProvider } from "@/lib/ai-provider";

export function getAiModelForTier(tier: QuotaTier) {
  const provider = resolveAiProvider();
  const legacy = !hasAiConfiguration();
  const defaultModel = provider === "openrouter-zdr" ? "openai/gpt-4.1-mini" :
    provider === "local" ? "local-model" :
      provider === "openai-compatible" ? "default" : "gpt-4.1-mini";
  const standardModel = process.env.AI_MODEL?.trim() ||
    (legacy ? process.env.OPENAI_MODEL?.trim() : undefined) || defaultModel;
  if (tier !== "PAID") {
    return standardModel;
  }
  return process.env.AI_PAID_MODEL?.trim() ||
    (legacy ? process.env.OPENAI_PAID_MODEL?.trim() : undefined) || standardModel;
}

export function getOpenAIModelForTier(tier: QuotaTier) {
  return getAiModelForTier(tier);
}
