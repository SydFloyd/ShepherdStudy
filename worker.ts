import handler from "vinext/server/fetch-handler";

import { securityHeaders } from "./config/security-headers.mjs";
import { withDatabaseRequest, type DatabaseRequestContext } from "./lib/db-request";

type Env = {
  ASSETS: NonNullable<DatabaseRequestContext["assets"]>;
  CRON_SECRET?: string;
};

type Context = { waitUntil(promise: Promise<unknown>): void };

function withSecurityHeaders(response: Response, pathname: string) {
  const headers = new Headers(response.headers);
  for (const { key, value } of securityHeaders()) {
    if (!headers.has(key)) headers.set(key, value);
  }
  if (/^\/api(\/|$)/.test(pathname) && !headers.has("Cache-Control")) {
    headers.set("Cache-Control", "no-store");
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

function dispatch(request: Request, env: Env, ctx: Context) {
  // vinext runs proxy.ts, including request ID propagation and logging.
  return withDatabaseRequest(
    () => handler.fetch(request, env, ctx),
    env.ASSETS,
    (promise) => ctx.waitUntil(promise)
  );
}

const SCANNER_PROBE_PATTERN =
  /(?:^|\/)\.env(?:$|\/|\.)|\.php(?:$|\/)|^\/(?:\.git(?:\/|$)|@id\/|@fs\/|wp-(?:admin|login|content|includes)(?:\/|$)|xmlrpc\.php$|cgi-bin\/|vendor\/phpunit(?:\/|$))/i;

function isScannerProbePath(pathname: string) {
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    // Keep raw pathname when a scanner sends malformed percent-encoding.
  }
  return SCANNER_PROBE_PATTERN.test(decoded);
}

export default {
  async fetch(request: Request, env: Env, ctx: Context) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/_shepherd-data/") || isScannerProbePath(url.pathname)) {
      return withSecurityHeaders(new Response("Not Found", { status: 404 }), url.pathname);
    }
    if (url.hostname === "www.shepstudy.org") {
      url.protocol = "https:";
      url.hostname = "shepstudy.org";
      url.port = "";
      return withSecurityHeaders(Response.redirect(url, 308), url.pathname);
    }
    return withSecurityHeaders(await dispatch(request, env, ctx), url.pathname);
  },

  async scheduled(_controller: unknown, env: Env, ctx: Context) {
    const secret = env.CRON_SECRET?.trim();
    if (!secret) return;
    const request = new Request("https://shepstudy.org/api/maintenance/cleanup", {
      headers: { Authorization: `Bearer ${secret}` }
    });
    const response = await dispatch(request, env, ctx);
    // Drain the stream so the request's Prisma client is disconnected.
    await response.arrayBuffer();
    if (!response.ok) throw new Error(`Maintenance cleanup returned ${response.status}`);
  }
};
