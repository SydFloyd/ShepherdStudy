import "server-only";

import { isIP } from "node:net";

import OpenAI from "openai";
import { z } from "zod";

import { createJsonStringFieldExtractor } from "@/lib/ai-json-stream";

export type AiProvider = "openrouter-zdr" | "local" | "openai-compatible" | "openai";
type JsonMode = "auto" | "json_object" | "prompt_only";

const AI_ENV_KEYS = [
  "AI_PROVIDER", "AI_BASE_URL", "AI_API_KEY", "AI_MODEL", "AI_PAID_MODEL",
  "AI_ZDR_REQUIRED", "AI_JSON_MODE", "AI_ALLOW_PRIVATE_HTTP", "AI_TIMEOUT_MS"
] as const;

function env(name: string) {
  return process.env[name]?.trim() || undefined;
}

export function hasAiConfiguration(): boolean {
  return AI_ENV_KEYS.some((name) => Boolean(env(name)));
}

function parseBaseUrl(value: string): URL {
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
      throw new Error();
    }
    return url;
  } catch {
    // Never include the configured URL (or embedded credentials) in errors.
    throw new Error("AI_BASE_URL must be an HTTP(S) URL without credentials, query parameters, or a fragment.");
  }
}

function isLoopback(host: string): boolean {
  return host === "localhost" || host === "[::1]" || (isIP(host) === 4 && host.startsWith("127."));
}

function isPrivateHost(host: string): boolean {
  if (isLoopback(host)) return true;
  if (isIP(host) !== 4) return false;
  const parts = host.split(".").map(Number);
  return parts[0] === 10 ||
    (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
    (parts[0] === 192 && parts[1] === 168);
}

function isOpenRouter(url: URL): boolean {
  return url.hostname === "openrouter.ai" || url.hostname.endsWith(".openrouter.ai");
}

export function resolveAiProvider(): AiProvider {
  const configured = env("AI_PROVIDER");
  if (configured) {
    if (["openrouter-zdr", "local", "openai-compatible", "openai"].includes(configured)) {
      return configured as AiProvider;
    }
    throw new Error("AI_PROVIDER must be openrouter-zdr, local, openai-compatible, or openai.");
  }
  const baseUrl = env("AI_BASE_URL");
  if (baseUrl) {
    const url = parseBaseUrl(baseUrl);
    if (isOpenRouter(url)) return "openrouter-zdr";
    return isPrivateHost(url.hostname) ? "local" : "openai-compatible";
  }
  // Also keeps model selection/builds safe before a key has been provisioned.
  return "openai";
}

function getConfig() {
  const provider = resolveAiProvider();
  const baseUrl = env("AI_BASE_URL") ||
    (provider === "openrouter-zdr" ? "https://openrouter.ai/api/v1" :
      provider === "local" ? "http://localhost:11434/v1" :
        provider === "openai" ? "https://api.openai.com/v1" : undefined);
  if (!baseUrl) throw new Error("AI_BASE_URL is required for an OpenAI-compatible AI study service.");
  const url = parseBaseUrl(baseUrl);
  if (provider === "openrouter-zdr" && !isOpenRouter(url)) {
    throw new Error("The openrouter-zdr provider requires an OpenRouter AI_BASE_URL.");
  }
  if (process.env.NODE_ENV === "production" && url.protocol !== "https:" &&
      !isLoopback(url.hostname) && env("AI_ALLOW_PRIVATE_HTTP") !== "true") {
    throw new Error("AI_BASE_URL requires HTTPS in production. For a trusted private inference endpoint, explicitly set AI_ALLOW_PRIVATE_HTTP=true.");
  }
  const jsonMode = env("AI_JSON_MODE") || "auto";
  if (!["auto", "json_object", "prompt_only"].includes(jsonMode)) {
    throw new Error("AI_JSON_MODE must be auto, json_object, or prompt_only.");
  }
  const timeout = Number(env("AI_TIMEOUT_MS") || "25000");
  if (!Number.isSafeInteger(timeout) || timeout <= 0) {
    throw new Error("AI_TIMEOUT_MS must be a positive integer in milliseconds.");
  }
  const legacy = !hasAiConfiguration();
  return {
    provider,
    baseURL: url.toString().replace(/\/+$/, ""),
    apiKey: env("AI_API_KEY") || (legacy ? env("OPENAI_API_KEY") : undefined) ||
      (provider === "local" ? "local-no-key" : undefined),
    // Null prevents the SDK from implicitly loading unrelated OPENAI_* values.
    organization: legacy ? env("OPENAI_ORGANIZATION") || null : null,
    project: legacy ? env("OPENAI_PROJECT") || null : null,
    enforceOpenRouterZdr: provider === "openrouter-zdr" ||
      (isOpenRouter(url) && env("AI_ZDR_REQUIRED") === "true"),
    jsonMode: jsonMode as JsonMode,
    timeout
  };
}

export function getAiPrivacyPosture() {
  const config = getConfig();
  // Outside OpenRouter this flag is an operator attestation about the endpoint's
  // agreement/logging setup; the compatible API cannot verify retention policies.
  const privacyRequired = config.enforceOpenRouterZdr || env("AI_ZDR_REQUIRED") === "true";
  return {
    provider: config.provider,
    zeroDataRetention: privacyRequired,
    noTraining: privacyRequired,
    selfHosted: config.provider === "local"
  };
}

export function extractJsonObject(raw: string): unknown {
  const text = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  try {
    return JSON.parse(text);
  } catch {
    // Scan balanced braces, respecting quoted strings and escapes. This avoids
    // swallowing trailing prose containing braces or accepting a truncated object.
    const start = text.indexOf("{");
    let depth = 0;
    let quoted = false;
    let escaped = false;
    for (let index = start; start >= 0 && index < text.length; index += 1) {
      const char = text[index];
      if (quoted) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === '"') quoted = false;
      } else if (char === '"') quoted = true;
      else if (char === "{") depth += 1;
      else if (char === "}" && --depth === 0) return JSON.parse(text.slice(start, index + 1));
    }
    throw new SyntaxError("AI study service returned invalid JSON.");
  }
}

function rejectsJsonMode(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const value = error as { status?: number; message?: string; error?: { message?: string; param?: string }; param?: string };
  const message = [value.message, value.error?.message, value.param, value.error?.param].join(" ");
  return value.status === 400 && /response[_ -]?format|json_object/i.test(message) &&
    /unsupported|not supported|does not support|not support|unknown|unrecognized|not allowed|unexpected|not permitted/i.test(message);
}

type JsonCompletionInput<S extends z.ZodTypeAny> = {
  model: string;
  messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[];
  schema: S;
};

function prepareJsonCompletion(input: Pick<JsonCompletionInput<z.ZodTypeAny>, "model" | "messages">) {
  const config = getConfig();
  if (!config.apiKey) throw new Error("AI study service API key is not configured. Set AI_API_KEY (or OPENAI_API_KEY for legacy configuration).");
  const client = new OpenAI({
    apiKey: config.apiKey,
    baseURL: config.baseURL,
    organization: config.organization,
    project: config.project,
    timeout: config.timeout,
    maxRetries: 2,
    ...(config.enforceOpenRouterZdr ? {
      defaultHeaders: { "HTTP-Referer": "https://shepstudy.com", "X-Title": "ShepherdStudy" }
    } : {})
  });
  const request = {
    model: input.model,
    messages: [
      { role: "system" as const, content: "Return only a valid JSON object. Do not include Markdown fences or surrounding prose. AI suggestions are assistive, never Scripture or pastoral authority." },
      ...input.messages
    ],
    ...(config.enforceOpenRouterZdr ? { provider: { data_collection: "deny", zdr: true } } : {})
  };
  return { client, request, jsonMode: config.jsonMode };
}

async function withJsonMode<T>(
  jsonMode: JsonMode,
  complete: (format: { response_format?: { type: "json_object" } }) => Promise<T>,
  canFallback?: () => boolean
): Promise<T> {
  try {
    return await complete(jsonMode === "prompt_only" ? {} : { response_format: { type: "json_object" } });
  } catch (error) {
    if (jsonMode !== "auto" || !rejectsJsonMode(error) || canFallback?.() === false) throw error;
    // Same provider, model and privacy constraints; only response_format changes.
    return complete({});
  }
}

export async function createAiJsonCompletion<S extends z.ZodTypeAny>(
  input: JsonCompletionInput<S>
): Promise<z.output<S>> {
  const { client, request, jsonMode } = prepareJsonCompletion(input);
  const completion = await withJsonMode(jsonMode, (format) =>
    client.chat.completions.create({ ...request, ...format })
  );
  const content = completion.choices[0]?.message?.content;
  if (!content) throw new Error("AI study service returned an empty response.");
  return input.schema.parse(extractJsonObject(content));
}

export async function createAiJsonStreamCompletion<S extends z.ZodTypeAny>(
  input: JsonCompletionInput<S> & {
    streamField?: string;
    onFieldDelta?: (delta: string) => void;
    signal?: AbortSignal;
  }
): Promise<z.output<S>> {
  const { client, request, jsonMode } = prepareJsonCompletion(input);
  const extractor = input.streamField !== undefined && input.onFieldDelta
    ? createJsonStringFieldExtractor(input.streamField)
    : null;
  let fullContent = "";

  // Retry a rejected format only before any model output has arrived.
  await withJsonMode(jsonMode, async (format) => {
    input.signal?.throwIfAborted();
    const stream = await client.chat.completions.create({ ...request, ...format, stream: true }, { signal: input.signal });

    for await (const chunk of stream) {
      input.signal?.throwIfAborted();
      const content = chunk.choices?.[0]?.delta?.content;
      if (!content) continue;
      fullContent += content;
      const text = extractor?.push(content);
      if (text) input.onFieldDelta?.(text);
    }
  }, () => !fullContent && !input.signal?.aborted);

  // The SDK can end its iterator normally when the transport is aborted.
  input.signal?.throwIfAborted();
  return input.schema.parse(extractJsonObject(fullContent));
}
