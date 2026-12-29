import { NextResponse } from "next/server";

import {
  isMetricsRequestAuthorized,
  PRIVATE_RESPONSE_HEADERS
} from "@/lib/admin-metrics-auth";
import { getRequestMeta, logEvent } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { getRequestId } from "@/lib/request-context";

export async function GET(req: Request) {
  const requestId = await getRequestId();
  const requestMeta = getRequestMeta({
    requestId,
    route: "/api/metrics/usage",
    method: req.method
  });

  if (!isMetricsRequestAuthorized(req)) {
    logEvent("warn", "usage_metrics.unauthorized", requestMeta);
    return NextResponse.json(
      { error: "Unauthorized." },
      { status: 401, headers: PRIVATE_RESPONSE_HEADERS }
    );
  }

  const now = new Date();
  const twentyFourHoursAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

  const anonymous = { userId: null };
  const lastWeek = { ...anonymous, createdAt: { gte: sevenDaysAgo } };
  const [totalEvents, eventsLast24h, eventsLast7d, byFeatureRows, byActionRows] =
    await Promise.all([
      prisma.usageEvent.count({ where: anonymous }),
      prisma.usageEvent.count({
        where: { ...anonymous, createdAt: { gte: twentyFourHoursAgo } }
      }),
      prisma.usageEvent.count({ where: lastWeek }),
      prisma.usageEvent.groupBy({
        by: ["feature"],
        where: lastWeek,
        _count: { _all: true }
      }),
      prisma.usageEvent.groupBy({
        by: ["action"],
        where: lastWeek,
        _count: { _all: true }
      })
    ]);

  const byFeature = byFeatureRows
    .map((row) => ({ feature: row.feature, count: row._count._all }))
    .sort((a, b) => b.count - a.count);
  const byAction = byActionRows
    .map((row) => ({ action: row.action, count: row._count._all }))
    .sort((a, b) => b.count - a.count);

  logEvent("info", "usage_metrics.ok", {
    ...requestMeta,
    totalEvents,
    eventsLast7d
  });

  return NextResponse.json(
    {
      generatedAt: now.toISOString(),
      summary: { totalEvents, eventsLast24h, eventsLast7d },
      byFeature,
      byAction
    },
    { headers: PRIVATE_RESPONSE_HEADERS }
  );
}
