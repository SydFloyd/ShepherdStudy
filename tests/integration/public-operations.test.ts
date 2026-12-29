import { GET as health } from "@/app/api/health/route";
import { GET as cleanup } from "@/app/api/maintenance/cleanup/route";
import { GET as usage } from "@/app/api/metrics/usage/route";
import { consumeQuota } from "@/lib/quota";
import { trackUsageSuccess } from "@/lib/usage-tracking";

const db = vi.hoisted(() => ({
  $queryRaw: vi.fn(),
  $transaction: vi.fn(),
  wordLensCache: { deleteMany: vi.fn() },
  esvVerseCache: { deleteMany: vi.fn() },
  rateLimitBucket: { deleteMany: vi.fn() },
  dailyQuotaUsage: { findUnique: vi.fn(), create: vi.fn() },
  usageEvent: { create: vi.fn(), count: vi.fn(), groupBy: vi.fn() }
}));

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/request-context", () => ({ getRequestId: () => "test" }));
vi.mock("@/lib/logger", () => ({ getRequestMeta: () => ({}), logEvent: vi.fn() }));
vi.mock("@/lib/sentry", () => ({ captureServerException: vi.fn() }));

function request(path: string, token?: string) {
  return new Request(`https://shepstudy.org/api/${path}`, {
    headers: token ? { authorization: `Bearer ${token}` } : {}
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

it("reports only database availability and disables health caching", async () => {
  const response = await health(request("health"));
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect((await response.json()).checks).toEqual({ db: "ok" });

  db.$queryRaw.mockRejectedValueOnce(new Error("Unavailable"));
  const failure = await health(request("health"));
  expect(failure.status).toBe(503);
  expect((await failure.json()).checks).toEqual({ db: "error" });
});

it("cleans only expired Scripture caches and rate limits with the cron bearer", async () => {
  const token = crypto.randomUUID();
  vi.stubEnv("CRON_SECRET", token);
  expect((await cleanup(request("maintenance/cleanup"))).status).toBe(401);
  expect(db.$transaction).not.toHaveBeenCalled();
  db.$transaction.mockImplementation((operations) => Promise.all(operations));
  db.wordLensCache.deleteMany.mockResolvedValue({ count: 1 });
  db.esvVerseCache.deleteMany.mockResolvedValue({ count: 2 });
  db.rateLimitBucket.deleteMany.mockResolvedValue({ count: 3 });

  const response = await cleanup(request("maintenance/cleanup", token));
  expect(await response.json()).toEqual({
    ok: true,
    expiredWordLensCacheRows: 1,
    expiredEsvCacheRows: 2,
    expiredRateLimitBuckets: 3
  });
  for (const table of [db.wordLensCache, db.esvVerseCache, db.rateLimitBucket]) {
    expect(table.deleteMany).toHaveBeenCalledWith({ where: { expiresAt: { lt: expect.any(Date) } } });
  }
});

it("returns only anonymous aggregate counts to the metrics bearer", async () => {
  const token = crypto.randomUUID();
  vi.stubEnv("ADMIN_METRICS_KEY", token);
  for (const candidate of [undefined, "incorrect"]) {
    const response = await usage(request("metrics/usage", candidate));
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toContain("no-store");
  }
  expect(db.usageEvent.count).not.toHaveBeenCalled();
  db.usageEvent.count.mockResolvedValueOnce(9).mockResolvedValueOnce(2).mockResolvedValueOnce(4);
  db.usageEvent.groupBy
    .mockResolvedValueOnce([{ feature: "STUDY", _count: { _all: 4 } }])
    .mockResolvedValueOnce([{ action: "submit", _count: { _all: 4 } }]);

  const response = await usage(request("metrics/usage", token));
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(await response.json()).toEqual({
    generatedAt: expect.any(String),
    summary: { totalEvents: 9, eventsLast24h: 2, eventsLast7d: 4 },
    byFeature: [{ feature: "STUDY", count: 4 }],
    byAction: [{ action: "submit", count: 4 }]
  });
  for (const [query] of [...db.usageEvent.count.mock.calls, ...db.usageEvent.groupBy.mock.calls]) {
    expect(query.where.userId).toBeNull();
  }
});

it("uses the same pseudonymous IP for quotas and events and omits prompt parameters", async () => {
  const req = request("study");
  req.headers.set("x-forwarded-for", "203.0.113.12");
  req.headers.set("x-source-route", "/study?prompt=private#fragment");
  db.$transaction.mockImplementation((run) => run(db));
  const decision = await consumeQuota({ feature: "STUDY", request: req });
  expect(decision.allowed).toBe(true);
  await trackUsageSuccess({
    request: req, feature: "STUDY", pagePath: "/study", apiRoute: "/api/study", action: "submit"
  });
  const { data } = db.usageEvent.create.mock.calls[0][0];
  expect(data).toMatchObject({ anonId: expect.stringMatching(/^[a-f0-9]{32}$/), userId: null, sourcePath: "/study" });
  expect(JSON.stringify(data)).not.toMatch(/private|203\.0\.113\.12/);
  expect(db.dailyQuotaUsage.create.mock.calls[0][0].data).toMatchObject({
    actorKey: `anon:${data.anonId}`, userId: null, feature: "STUDY"
  });
});
