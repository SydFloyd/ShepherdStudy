import { databaseRequest } from "@/lib/db-request";

export function captureServerException(
  error: unknown,
  context?: Record<string, string | number | boolean | null | undefined>
) {
  const dsn = process.env.SENTRY_DSN?.trim();
  if (!dsn) return;

  async function report(dsn: string) {
    const url = new URL(dsn);
    const project = url.pathname.split("/").pop();
    if (!url.username || !project || !/^https?:$/.test(url.protocol)) return;
    const endpoint = new URL(`api/${project}/envelope/`, url.origin + url.pathname);
    endpoint.searchParams.set("sentry_key", url.username);
    endpoint.searchParams.set("sentry_version", "7");

    const event_id = crypto.randomUUID().replaceAll("-", "");
    const event = {
      event_id,
      timestamp: Date.now() / 1000,
      platform: "javascript",
      level: "error",
      environment: process.env.NODE_ENV,
      exception: {
        values: [{
          type: error instanceof Error ? error.name : "Error",
          value: error instanceof Error ? error.message : String(error)
        }]
      },
      tags: Object.fromEntries(Object.entries(context ?? {}).map(([key, value]) => [key, String(value)]))
    };
    const response = await fetch(endpoint, {
      method: "POST",
      signal: AbortSignal.timeout(5_000),
      headers: { "Content-Type": "application/x-sentry-envelope" },
      body: [
        JSON.stringify({ event_id, sent_at: new Date().toISOString() }),
        JSON.stringify({ type: "event" }),
        JSON.stringify(event)
      ].join("\n")
    });
    await response.body?.cancel();
  }

  const pending = report(dsn).catch(() => {});
  try {
    databaseRequest.getStore()?.waitUntil?.(pending);
  } catch {
    // Reporting is best effort even if the Worker context has already closed.
  }
}
