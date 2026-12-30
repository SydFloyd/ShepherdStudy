import type { PrismaClient } from "@prisma/client";

import { databaseRequest, withDatabaseRequest } from "@/lib/db-request";
import { getPseudonymousRequestActor, pseudonymousDigest } from "@/lib/request-actor";
import worker from "@/worker";

const dispatch = vi.hoisted(() => vi.fn());
vi.mock("vinext/server/fetch-handler", () => ({ default: { fetch: dispatch } }));

const env = { ASSETS: { fetch: vi.fn() } };
const ctx = { waitUntil: vi.fn() };
const request = (path: string) => new Request(new URL(path, "https://shepstudy.org"));

function attachClient() {
  const disconnect = vi.fn(async () => {});
  databaseRequest.getStore()!.prisma = { $disconnect: disconnect } as unknown as PrismaClient;
  return disconnect;
}

describe("Cloudflare Worker", () => {
  it("keeps raw data private and redirects www with the path and query intact", async () => {
    const blocked = await worker.fetch(request("/_shepherd-data/semantic/neighbors.bin"), env, ctx);
    expect(blocked.status).toBe(404);
    expect(blocked.headers.get("x-frame-options")).toBe("DENY");
    const redirect = await worker.fetch(request("https://www.shepstudy.org/explore?q=test"), env, ctx);
    expect(redirect.status).toBe(308);
    expect(redirect.headers.get("location")).toBe("https://shepstudy.org/explore?q=test");
    expect(dispatch).not.toHaveBeenCalled();
    expect(env.ASSETS.fetch).not.toHaveBeenCalled();
  });

  it.each([
    "/.env",
    "/frontend/.env",
    "/images/admin.php",
    "/.git/config",
    "/@id/__vite-browser-external:payload",
    "/@fs/proc/self/environ",
    "/wp-login.php",
    "/wp-admin/install.php"
  ])("short-circuits scanner probe %s without invoking SSR", async (probePath) => {
    const response = await worker.fetch(request(probePath), env, ctx);
    expect(response.status).toBe(404);
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("trusts edge IPs in the Worker and preserves route-specific headers", async () => {
    dispatch.mockImplementationOnce(async () => {
      expect(databaseRequest.getStore()?.assets).toBe(env.ASSETS);
      expect(getPseudonymousRequestActor({
        "cf-connecting-ip": "203.0.113.10",
        "x-vercel-forwarded-for": "192.0.2.1"
      })).toBe(pseudonymousDigest("203.0.113.10"));
      return new Response(null, { headers: { "Cache-Control": "private, no-store" } });
    });
    const result = await worker.fetch(request("/api/health"), env, ctx);
    expect(result.headers.get("cache-control")).toBe("private, no-store");
    expect(result.headers.get("content-security-policy-report-only")).toContain("frame-ancestors 'none'");
    expect(databaseRequest.getStore()).toBeUndefined();

    dispatch.mockResolvedValueOnce(new Response(null));
    const api = await worker.fetch(request("/api/bible/search"), env, ctx);
    expect(api.headers.get("cache-control")).toBe("no-store");
  });

  it("skips unconfigured cleanup and drains scheduled responses before returning", async () => {
    await worker.scheduled({}, env, ctx);
    expect(dispatch).not.toHaveBeenCalled();
    let disconnect: ReturnType<typeof attachClient> | undefined;
    dispatch.mockImplementationOnce(async (req: Request) => {
      expect(req.url).toBe("https://shepstudy.org/api/maintenance/cleanup");
      expect(req.headers.get("authorization")).toBe("Bearer test-only");
      disconnect = attachClient();
      return Response.json({ ok: true });
    });
    await worker.scheduled({}, { ...env, CRON_SECRET: "test-only" }, ctx);
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it.each(["close", "cancel", "error"])("disconnects exactly once on stream %s", async (end) => {
    let source!: ReadableStreamDefaultController<Uint8Array>;
    let disconnect!: ReturnType<typeof attachClient>;
    const response = await withDatabaseRequest(async () => {
      disconnect = attachClient();
      return new Response(new ReadableStream<Uint8Array>({ start(controller) { source = controller; } }));
    });
    expect(disconnect).not.toHaveBeenCalled();
    if (end === "cancel") {
      await response.body!.cancel();
    } else if (end === "error") {
      source.error(new Error("stream failed"));
      await expect(response.text()).rejects.toThrow("stream failed");
    } else {
      source.close();
      await response.text();
    }
    expect(disconnect).toHaveBeenCalledOnce();
  });
});
