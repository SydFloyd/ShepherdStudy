import { randomUUID } from "node:crypto";

import { QuotaFeature } from "@prisma/client";

import { prisma } from "@/lib/prisma";

const describePostgres =
  process.env.RUN_POSTGRES_INTEGRATION === "1" ? describe : describe.skip;

describePostgres("PostgreSQL concurrency controls", () => {
  afterAll(async () => {
    await prisma.$disconnect();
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

      await prisma.dailyQuotaUsage.deleteMany({ where: { actorKey } });
      vi.unstubAllEnvs();
    },
    30_000
  );
});
