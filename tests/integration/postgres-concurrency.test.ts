import { randomUUID } from "node:crypto";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, QuotaFeature } from "@prisma/client";

const describePostgres =
  process.env.RUN_POSTGRES_INTEGRATION === "1" ? describe : describe.skip;

describePostgres("PostgreSQL concurrency controls", () => {
  let testPrisma: PrismaClient | undefined;

  beforeAll(() => {
    // CI runs against a local TCP Postgres container; use PrismaPg rather than
    // the Neon WebSocket adapter used in Cloudflare Workers.
    testPrisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL })
    });
    (globalThis as { prisma?: PrismaClient }).prisma = testPrisma;
  });

  afterAll(async () => {
    await testPrisma?.$disconnect();
    delete (globalThis as { prisma?: PrismaClient }).prisma;
  });

  it(
    "does not exceed a burst quota under concurrent requests",
    async () => {
      vi.stubEnv("ANONYMOUS_STUDY_DAILY_LIMIT", "100");
      vi.stubEnv("ANONYMOUS_STUDY_BURST_PER_MINUTE", "5");
      vi.resetModules();
      const quota = await import("@/lib/quota");
      vi.stubEnv("RATE_LIMIT_SECRET", randomUUID());
      const request = new Request("https://example.com/api/study", {
        headers: { "x-forwarded-for": "198.51.100.1" }
      });
      const actorKey = quota.__testables.getActorKey(request);

      const decisions = await Promise.all(
        Array.from({ length: 12 }, () =>
          quota.consumeQuota({
            request,
            feature: QuotaFeature.STUDY
          })
        )
      );

      expect(decisions.filter((decision) => decision.allowed)).toHaveLength(5);
      expect(decisions.filter((decision) => !decision.allowed)).toHaveLength(7);

      await testPrisma!.dailyQuotaUsage.deleteMany({ where: { actorKey } });
      vi.unstubAllEnvs();
    },
    30_000
  );
});
