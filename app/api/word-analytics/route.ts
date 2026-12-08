import { NextResponse } from "next/server";
import { z } from "zod";

import { getRequestMeta, logEvent } from "@/lib/logger";
import { isPrismaDatabaseUnavailableError } from "@/lib/prisma-errors";
import { readJsonBody, requestBodyErrorResponse } from "@/lib/request-body";
import { getRequestId } from "@/lib/request-context";
import { captureServerException } from "@/lib/sentry";
import { buildWordAnalyticsPayload, searchLexiconEntries } from "@/lib/word-analytics";

const inputSchema = z.object({
  query: z.string().trim().min(1).max(120),
  sourceTranslation: z.enum(["ugnt", "uhb"]).optional(),
  book: z.string().trim().min(1).max(60).optional(),
  page: z.number().int().min(1).optional(),
  pageSize: z.number().int().min(10).max(100).optional()
});

const searchSchema = z.object({
  mode: z.literal("lexicon").default("lexicon"),
  q: z.string().trim().max(120).default(""),
  language: z.enum(["all", "hebrew", "greek"]).default("all"),
  page: z.coerce.number().int().min(1).max(1_000_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20)
}).strict();

function failureResponse(error: unknown, requestId: string, method: string) {
  if (error instanceof z.ZodError) {
    return NextResponse.json({ error: "Invalid word analytics request." }, { status: 400 });
  }
  if (isPrismaDatabaseUnavailableError(error)) {
    return NextResponse.json(
      { error: "The local lexicon is temporarily unavailable. Please try again shortly." },
      { status: 503, headers: { "Retry-After": "30" } }
    );
  }
  captureServerException(error, { route: "/api/word-analytics", requestId });
  logEvent("error", "word_analytics.failure", { requestId, method, error });
  return NextResponse.json({ error: "Unable to load the lexicon right now." }, { status: 500 });
}

// Local Scripture data is freely browsable. Neither handler uses AI quota.
export async function GET(req: Request) {
  const requestId = await getRequestId();
  try {
    const params = new URL(req.url).searchParams;
    for (const key of params.keys()) {
      if (params.getAll(key).length > 1) {
        return NextResponse.json({ error: "Invalid lexicon search request." }, { status: 400 });
      }
    }
    const input = searchSchema.parse(Object.fromEntries(params));
    const payload = await searchLexiconEntries({ query: input.q, language: input.language, page: input.page, pageSize: input.pageSize });
    return NextResponse.json(payload, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return failureResponse(error, requestId, req.method);
  }
}

export async function POST(req: Request) {
  const requestId = await getRequestId();
  const requestMeta = getRequestMeta({
    requestId,
    route: "/api/word-analytics",
    method: req.method
  });

  try {
    const input = inputSchema.parse(await readJsonBody(req));

    const payload = await buildWordAnalyticsPayload({
      query: input.query,
      sourceTranslation: input.sourceTranslation,
      book: input.book,
      page: input.page,
      pageSize: input.pageSize
    });
    if (!payload) {
      return NextResponse.json(
        { error: "No single lexicon root found. Search the lexicon to choose a Strong's entry." },
        { status: 404 }
      );
    }

    logEvent("info", "word_analytics.ok", {
      ...requestMeta,
      query: payload.query.input,
      resolvedStrong: payload.query.resolvedStrong,
      sourceTranslation: payload.query.sourceTranslation,
      totalBooks: payload.bookStats.length,
      totalOccurrences: payload.occurrences.total
    });

    return NextResponse.json(payload);
  } catch (error) {
    const bodyErrorResponse = requestBodyErrorResponse(error);
    if (bodyErrorResponse) {
      return bodyErrorResponse;
    }

    return failureResponse(error, requestId, req.method);
  }
}
