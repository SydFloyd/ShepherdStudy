type AiErrorLike = {
  status?: unknown;
  code?: unknown;
  type?: unknown;
  message?: unknown;
  name?: unknown;
  cause?: unknown;
  error?: unknown;
};

export type AiUserFacingError = {
  status: number;
  code: string | null;
  message: string;
};
export type OpenAiUserFacingError = AiUserFacingError;

function asString(input: unknown): string | null {
  return typeof input === "string" && input.trim().length > 0 ? input : null;
}

function asNumber(input: unknown): number | null {
  return typeof input === "number" && Number.isFinite(input) ? input : null;
}

export function mapAiErrorToResponse(
  error: unknown
): AiUserFacingError | null {
  if (!error || typeof error !== "object") {
    return null;
  }

  const maybe = error as AiErrorLike;
  const nested = maybe.error && typeof maybe.error === "object" ? maybe.error as AiErrorLike : {};
  const status = asNumber(maybe.status) ?? asNumber(nested.status);
  const code = asString(maybe.code) ?? asString(nested.code);
  const type = asString(maybe.type) ?? asString(nested.type);
  // Only known codes may reach logs/responses. Upstream strings can contain secrets.
  const safeCodes = ["insufficient_quota", "rate_limit_exceeded", "invalid_api_key", "authentication_error", "permission_denied", "ECONNREFUSED", "ETIMEDOUT", "ECONNRESET"];
  const errorKey = safeCodes.find((known) => known === code || known === type) ?? null;
  let details = `${asString(maybe.message) ?? ""} ${asString(nested.message) ?? ""} ${code ?? ""} ${type ?? ""} ${asString(maybe.name) ?? ""}`;
  let cause = maybe.cause;
  for (let depth = 0; depth < 4 && cause && typeof cause === "object"; depth += 1) {
    const value = cause as AiErrorLike;
    details += ` ${asString(value.message) ?? ""} ${asString(value.code) ?? ""} ${asString(value.name) ?? ""}`;
    cause = value.cause;
  }
  const message = details.toLowerCase();

  if ((status === 404 || status === 422) &&
      /no endpoints found|zero.?data.?retention|\bzdr\b|data policy|data_collection/.test(message)) {
    return {
      status: 503,
      code: "ai_zdr_unavailable",
      message: "AI study service has no endpoint available under the required privacy policy. Ask the administrator to select a ZDR-capable model or check provider privacy routing settings."
    };
  }

  const isInsufficientQuota =
    code === "insufficient_quota" ||
    type === "insufficient_quota" ||
    message.includes("exceeded your current quota");

  if (isInsufficientQuota) {
    return {
      status: 429,
      code: errorKey,
      message:
        "AI study service quota is unavailable. Ask the administrator to check the provider's billing and usage allowance."
    };
  }

  if (status === 429) {
    return {
      status: 429,
      code: errorKey,
      message:
        "AI study service rate limit reached. Please wait briefly and try again."
    };
  }

  if (status === 401 || status === 403) {
    return {
      status,
      code: errorKey,
      message:
        "AI study service credentials are not authorized. Ask the administrator to check the server's AI_API_KEY and provider permissions."
    };
  }

  if (status && status >= 500) {
    return {
      status: 502,
      code: errorKey,
      message:
        "AI study service is temporarily unavailable. Please retry in a moment."
    };
  }

  if (/etimedout|aborterror|apiconnectiontimeouterror|timed? ?out|timeout/.test(message)) {
    return {
      status: 504,
      code: "ai_timeout",
      message: "AI study service took too long to respond. Please retry; if this continues, ask the administrator to check inference availability and AI_TIMEOUT_MS."
    };
  }
  if (/econnrefused|econnreset|enotfound|ehostunreach|fetch failed|connection error|apiconnectionerror/.test(message)) {
    return {
      status: 503,
      code: "ai_connection_failed",
      message: "AI study service could not be reached. Ask the administrator to check that the inference server is running and reachable from ShepherdStudy."
    };
  }
  return null;
}

export const mapOpenAiErrorToResponse = mapAiErrorToResponse;
