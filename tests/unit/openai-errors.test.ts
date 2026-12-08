import { mapAiErrorToResponse, mapOpenAiErrorToResponse } from "@/lib/openai-errors";

describe("provider-neutral AI errors", () => {
  it("keeps the legacy export as an alias", () => {
    expect(mapOpenAiErrorToResponse).toBe(mapAiErrorToResponse);
  });

  it.each([
    [{ status: 401, code: "invalid_api_key" }, 401, "credentials"],
    [{ status: 403 }, 403, "credentials"],
    [{ status: 429 }, 429, "rate limit"],
    [{ code: "insufficient_quota" }, 429, "billing"],
    [{ type: "insufficient_quota" }, 429, "billing"],
    [{ message: "You exceeded your current quota" }, 429, "billing"],
    [{ status: 500 }, 502, "temporarily unavailable"],
    [{ status: 503 }, 502, "temporarily unavailable"],
    [{ status: 404, message: "No endpoints found matching your data policy" }, 503, "privacy policy"],
    [{ status: 422, message: "ZDR constraint cannot be satisfied" }, 503, "ZDR-capable"],
    [{ status: 422, error: { message: "No endpoints found" } }, 503, "privacy policy"],
    [{ code: "ECONNREFUSED", message: "connect ECONNREFUSED 192.168.1.50:8000" }, 503, "inference server"],
    [{ message: "fetch failed", cause: { code: "ECONNREFUSED" } }, 503, "inference server"],
    [{ message: "Connection error.", name: "APIConnectionError" }, 503, "inference server"],
    [{ message: "fetch failed", cause: { code: "ETIMEDOUT" } }, 504, "AI_TIMEOUT_MS"],
    [{ code: "ETIMEDOUT" }, 504, "AI_TIMEOUT_MS"],
    [{ name: "AbortError" }, 504, "AI_TIMEOUT_MS"],
    [{ name: "APIConnectionTimeoutError" }, 504, "AI_TIMEOUT_MS"]
  ])("maps %j to %s", (error, status, fragment) => {
    const mapped = mapAiErrorToResponse(error);
    expect(mapped?.status).toBe(status);
    expect(mapped?.message).toContain(fragment);
    expect(mapped?.message).toContain("AI study service");
    expect(mapped?.message).not.toContain("OpenAI");
  });

  it.each([401, 403, 429, 500, 404, 422])("never echoes upstream secrets or private URLs for %s", (status) => {
    const secret = "sk-private-provider-key";
    const url = "http://192.168.1.50:8000/v1";
    const result = mapAiErrorToResponse({ status, code: `${secret} ${url}`, message: `No endpoints found: ${secret} at ${url}` });
    expect(result).not.toBeNull();
    expect(JSON.stringify(result)).not.toContain(secret);
    expect(JSON.stringify(result)).not.toContain(url);
  });

  it.each([null, undefined, "oops", new Error("unrelated failure"), { status: 400 }, { status: 404, message: "Unknown model" }])("leaves unrelated errors to the caller", (error) => {
    expect(mapAiErrorToResponse(error)).toBeNull();
  });
});
