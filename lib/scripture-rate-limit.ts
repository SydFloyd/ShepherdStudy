import { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";
import {
  getPseudonymousRequestActor,
  RequestHeaderSource
} from "@/lib/request-actor";

const DBS_READ_WINDOW_MS = 10 * 60 * 1000;
const ESV_MINUTE_WINDOW_MS = 60 * 1000;
const ESV_HOUR_WINDOW_MS = 60 * 60 * 1000;
const ESV_DAY_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_TRANSACTION_ATTEMPTS = 6;

type RateLimitRule = {
  key: string;
  limit: number;
  windowMs: number;
  scope: "actor" | "global";
};

export type RateLimitDecision =
  | { allowed: true }
  | {
      allowed: false;
      retryAfterSeconds: number;
      scope: RateLimitRule["scope"];
    };

function readPositiveInteger(
  value: string | undefined,
  fallback: number,
  maximum: number
) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    return fallback;
  }
  return Math.min(parsed, maximum);
}

function getDbsReadRules(input: {
  headers: RequestHeaderSource;
}): RateLimitRule[] {
  return [
    {
      key: `dbs_read:actor:${getPseudonymousRequestActor(input.headers)}`,
      limit: readPositiveInteger(
        process.env.DBS_READS_PER_10_MINUTES,
        120,
        10_000
      ),
      windowMs: DBS_READ_WINDOW_MS,
      scope: "actor"
    },
    {
      key: "dbs_read:global",
      limit: readPositiveInteger(
        process.env.DBS_GLOBAL_READS_PER_10_MINUTES,
        5_000,
        100_000
      ),
      windowMs: DBS_READ_WINDOW_MS,
      scope: "global"
    }
  ];
}

function getEsvApiRules(): RateLimitRule[] {
  return [
    {
      key: "esv_api:global:minute",
      limit: readPositiveInteger(process.env.ESV_REQUESTS_PER_MINUTE, 30, 30),
      windowMs: ESV_MINUTE_WINDOW_MS,
      scope: "global"
    },
    {
      key: "esv_api:global:hour",
      limit: readPositiveInteger(process.env.ESV_REQUESTS_PER_HOUR, 500, 500),
      windowMs: ESV_HOUR_WINDOW_MS,
      scope: "global"
    },
    {
      key: "esv_api:global:day",
      limit: readPositiveInteger(process.env.ESV_REQUESTS_PER_DAY, 2_500, 2_500),
      windowMs: ESV_DAY_WINDOW_MS,
      scope: "global"
    }
  ];
}

function activeCount(
  record: { count: number; expiresAt: Date } | undefined,
  now: Date
) {
  return record && record.expiresAt.getTime() > now.getTime()
    ? record.count
    : 0;
}

function blockedDecision(
  rules: RateLimitRule[],
  records: Map<string, { count: number; expiresAt: Date }>,
  now: Date
): RateLimitDecision | null {
  for (const rule of rules) {
    const record = records.get(rule.key);
    if (record && activeCount(record, now) >= rule.limit) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((record.expiresAt.getTime() - now.getTime()) / 1_000)
        ),
        scope: rule.scope
      };
    }
  }
  return null;
}

function isRetryableConflict(error: unknown) {
  if (!error || typeof error !== "object") {
    return false;
  }
  const code = (error as { code?: unknown }).code;
  return code === "P2002" || code === "P2034";
}

async function consumeRules(
  rules: RateLimitRule[]
): Promise<RateLimitDecision> {
  async function consumeInTransaction() {
    const now = new Date();
    return prisma.$transaction(
      async (tx) => {
        const records = await tx.rateLimitBucket.findMany({
          where: { key: { in: rules.map((rule) => rule.key) } },
          select: { key: true, count: true, expiresAt: true }
        });
        const recordMap = new Map(
          records.map((record) => [record.key, record])
        );
        const blocked = blockedDecision(rules, recordMap, now);
        if (blocked) {
          return blocked;
        }

        for (const rule of rules) {
          const record = recordMap.get(rule.key);
          if (activeCount(record, now) > 0) {
            await tx.rateLimitBucket.update({
              where: { key: rule.key },
              data: { count: { increment: 1 } }
            });
          } else {
            await tx.rateLimitBucket.upsert({
              where: { key: rule.key },
              create: {
                key: rule.key,
                count: 1,
                windowStart: now,
                expiresAt: new Date(now.getTime() + rule.windowMs)
              },
              update: {
                count: 1,
                windowStart: now,
                expiresAt: new Date(now.getTime() + rule.windowMs)
              }
            });
          }
        }

        return { allowed: true as const };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
    );
  }

  for (let attempt = 0; attempt < MAX_TRANSACTION_ATTEMPTS; attempt += 1) {
    try {
      return await consumeInTransaction();
    } catch (error) {
      if (!isRetryableConflict(error) || attempt === MAX_TRANSACTION_ATTEMPTS - 1) {
        throw error;
      }
    }
  }

  throw new Error("Unable to consume Scripture rate limit.");
}

export function consumeDbsReadRateLimit(input: {
  headers: RequestHeaderSource;
}) {
  return consumeRules(getDbsReadRules(input));
}

export function consumeEsvApiQuota() {
  return consumeRules(getEsvApiRules());
}

export const __testables = {
  getDbsReadRules,
  getEsvApiRules,
  readPositiveInteger
};
