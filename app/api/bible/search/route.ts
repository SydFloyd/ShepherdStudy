import { NextResponse } from "next/server";
import { z } from "zod";

import { consumeDbsReadRateLimit } from "@/lib/scripture-rate-limit";
import { isDbsTranslation } from "@/lib/bible";
import { searchBible } from "@/lib/bible-search";
import { bibleSearchInputSchema, parseBibleSearchQuery } from "@/lib/bible-search-query";
import { BibleProviderError, bibleProviderErrorResponse } from "@/lib/bible-provider-error";
import { EsvDisplayBudget, toEsvDisplaySelection } from "@/lib/esv-compliance";
import { isPrismaDatabaseUnavailableError } from "@/lib/prisma-errors";
import { readJsonBody, requestBodyErrorResponse } from "@/lib/request-body";

async function search(req: Request, readInput: () => Promise<unknown>) {
  try {
    const input = bibleSearchInputSchema.parse(await readInput());
    if (isDbsTranslation(input.translation) && parseBibleSearchQuery(input.q).mode === "reference") {
      const limit = await consumeDbsReadRateLimit({ headers: req.headers });
      if (!limit.allowed) return NextResponse.json({ error: "Too many Bible text requests. Please wait and retry." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } });
    }
    const result = await searchBible(input);
    if (result.mode === "reference") {
      if (!result.directReference) return NextResponse.json(result, { status: 404 });
      await new EsvDisplayBudget().assert(toEsvDisplaySelection(result.directReference));
    }
    return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const bodyError = requestBodyErrorResponse(error);
    if (bodyError) return bodyError;
    if (error instanceof z.ZodError) return NextResponse.json({ error: error.issues[0]?.message ?? "Invalid Bible search request." }, { status: 400 });
    if (error instanceof BibleProviderError) return bibleProviderErrorResponse(error);
    if (isPrismaDatabaseUnavailableError(error)) return NextResponse.json({ error: "Database temporarily unavailable. Please retry in a moment." }, { status: 503 });
    return NextResponse.json({ error: "Unable to search Scripture right now." }, { status: 500 });
  }
}

export function GET(req: Request) {
  return search(req, async () => Object.fromEntries(new URL(req.url).searchParams));
}

export function POST(req: Request) {
  return search(req, () => readJsonBody(req));
}
