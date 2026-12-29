import { getBearerToken, safeEqualSecret } from "@/lib/secret-auth";

export function isMetricsRequestAuthorized(request: Request) {
  const expected = process.env.ADMIN_METRICS_KEY?.trim();
  if (!expected || expected.length < 16) {
    return false;
  }

  const candidate = getBearerToken(request);
  return Boolean(candidate && safeEqualSecret(candidate, expected));
}

export const PRIVATE_RESPONSE_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
  Pragma: "no-cache"
} as const;
