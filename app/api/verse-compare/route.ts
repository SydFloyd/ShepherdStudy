import { NextResponse } from "next/server";
import { z } from "zod";

import {
  bibleTranslationIdSchema,
  DEFAULT_BIBLE_TRANSLATION,
  getLocalBibleVersion,
  getTranslationLabel,
  isDbsTranslation,
  toBibleSourceInfo
} from "@/lib/bible";
import { resolvePassageFromBible } from "@/lib/bible-provider";
import {
  BibleProviderError,
  bibleProviderErrorResponse,
  getBibleProviderPublicError
} from "@/lib/bible-provider-error";
import { consumeDbsReadRateLimit } from "@/lib/scripture-rate-limit";
import {
  EsvDisplayBudget,
  toEsvDisplaySelection
} from "@/lib/esv-compliance";
import { prisma } from "@/lib/prisma";
import { isPrismaDatabaseUnavailableError } from "@/lib/prisma-errors";
import { getRequestId } from "@/lib/request-context";
import { readJsonBody, requestBodyErrorResponse } from "@/lib/request-body";
import { parseScriptureReference } from "@/lib/scripture";
import { trackUsageSuccess } from "@/lib/usage-tracking";
import type { CompareColumn } from "@/lib/verse-compare-contract";

const inputSchema = z.object({
  reference: z.string().trim().min(1).max(120),
  leftTranslation: bibleTranslationIdSchema.default(DEFAULT_BIBLE_TRANSLATION),
  rightTranslation: bibleTranslationIdSchema.default("kjv"),
  translations: z.array(bibleTranslationIdSchema).min(2).max(6).optional()
}).refine((input) => !input.translations || new Set(input.translations).size >= 2, {
  message: "Choose at least two different translations.",
  path: ["translations"]
});

function formatChapterReference(book: string, chapter: number) {
  return `${book} ${chapter}`;
}

async function getAdjacentChapterReferences(input: {
  translation: string;
  book: string;
  chapter: number;
}) {
  const current = await prisma.bibleVerse.findFirst({
    where: {
      translation: input.translation,
      book: input.book,
      chapter: input.chapter
    },
    orderBy: {
      verse: "asc"
    },
    select: {
      bookOrder: true,
      chapter: true
    }
  });

  if (!current) {
    return { previousReference: null, nextReference: null };
  }

  const [previousChapter, nextChapter] = await Promise.all([
    prisma.bibleVerse.findFirst({
      where: {
        translation: input.translation,
        OR: [
          { bookOrder: { lt: current.bookOrder } },
          {
            bookOrder: current.bookOrder,
            chapter: { lt: current.chapter }
          }
        ]
      },
      orderBy: [{ bookOrder: "desc" }, { chapter: "desc" }, { verse: "asc" }],
      select: {
        book: true,
        chapter: true
      }
    }),
    prisma.bibleVerse.findFirst({
      where: {
        translation: input.translation,
        OR: [
          { bookOrder: { gt: current.bookOrder } },
          {
            bookOrder: current.bookOrder,
            chapter: { gt: current.chapter }
          }
        ]
      },
      orderBy: [{ bookOrder: "asc" }, { chapter: "asc" }, { verse: "asc" }],
      select: {
        book: true,
        chapter: true
      }
    })
  ]);

  return {
    previousReference: previousChapter
      ? formatChapterReference(previousChapter.book, previousChapter.chapter)
      : null,
    nextReference: nextChapter
      ? formatChapterReference(nextChapter.book, nextChapter.chapter)
      : null
  };
}

export async function POST(req: Request) {
  const requestId = await getRequestId();

  try {
    const input = inputSchema.parse(await readJsonBody(req));
    const parsed = parseScriptureReference(input.reference);
    if (!parsed) {
      return NextResponse.json(
        { error: "Please provide a valid reference (example: John 3:16)." },
        { status: 400 }
      );
    }

    const legacy = input.translations === undefined;
    const translations = input.translations
      ? Array.from(new Set(input.translations))
      : [input.leftTranslation, input.rightTranslation];

    if (translations.some(isDbsTranslation)) {
      const rateLimit = await consumeDbsReadRateLimit({
        headers: req.headers
      });
      if (!rateLimit.allowed) {
        return NextResponse.json(
          { error: "Too many Bible text requests. Please wait and retry." },
          {
            status: 429,
            headers: {
              "Retry-After": String(rateLimit.retryAfterSeconds)
            }
          }
        );
      }
    }

    const resolved = await Promise.allSettled(translations.map((translation) =>
      resolvePassageFromBible({ reference: input.reference, translation })
    ));
    // Preserve the legacy all-or-nothing resolution before checking display budgets.
    if (legacy) {
      for (const result of resolved) {
        if (result.status === "rejected") throw result.reason;
      }
      for (const result of resolved) {
        if (result.status === "fulfilled" && !result.value.ok) {
          return NextResponse.json({ error: result.value.message }, { status: 404 });
        }
      }
    }
    const esvDisplayBudget = new EsvDisplayBudget();
    const columns: CompareColumn[] = [];
    let anchor: { reference: string; book: string; translation: string } | null = null;
    for (const [index, result] of resolved.entries()) {
      const translation = translations[index];
      const localVersion = getLocalBibleVersion(translation);
      const unavailable = (reason: string): CompareColumn => ({
        translation,
        translationName: getTranslationLabel(translation),
        source: localVersion ? toBibleSourceInfo(localVersion) : null,
        verses: [],
        unavailableReason: reason
      });
      if (result.status === "rejected") {
        if (legacy || !(result.reason instanceof BibleProviderError)) throw result.reason;
        columns.push(unavailable(getBibleProviderPublicError(result.reason).message));
        continue;
      }
      const passage = result.value;
      if (!passage.ok) {
        if (legacy) return NextResponse.json({ error: passage.message }, { status: 404 });
        columns.push(unavailable(passage.message));
        continue;
      }
      try {
        // One shared budget covers every column, including editions resolved to ESV
        // by their provider. Never return the text of a rejected selection.
        await esvDisplayBudget.assert(toEsvDisplaySelection({
          translation: passage.source.translation, source: passage.source,
          reference: passage.resolvedReference, verses: passage.selectedVerses
        }));
      } catch (error) {
        if (legacy || !(error instanceof BibleProviderError)) throw error;
        columns.push({ ...unavailable(getBibleProviderPublicError(error).message),
          source: passage.source, translationName: passage.translationName });
        continue;
      }
      anchor ??= { reference: passage.resolvedReference, book: passage.resolvedBook,
        translation: passage.source.provider === "local" ? translation : "web" };
      columns.push({
        translation: passage.source.translation,
        translationName: passage.translationName,
        source: passage.source,
        verses: passage.selectedVerses.map(({ verse, paragraph, text }) => ({ verse, paragraph, text: text.trim() }))
      });
    }
    const { previousReference, nextReference } = anchor
      ? await getAdjacentChapterReferences({ translation: anchor.translation, book: anchor.book, chapter: parsed.chapter })
      : { previousReference: null, nextReference: null };

    await trackUsageSuccess({
      request: req,
      feature: "COMPARE",
      pagePath: "/compare",
      apiRoute: "/api/verse-compare",
      action: "compare",
      requestId
    });

    return NextResponse.json({
      reference: anchor?.reference ?? input.reference,
      previousReference,
      nextReference,
      columns,
      left: columns[0],
      right: columns[1]
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const bodyErrorResponse = requestBodyErrorResponse(error);
    if (bodyErrorResponse) {
      return bodyErrorResponse;
    }

    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Invalid verse comparison request." },
        { status: 400 }
      );
    }
    if (error instanceof BibleProviderError) {
      return bibleProviderErrorResponse(error);
    }
    if (isPrismaDatabaseUnavailableError(error)) {
      return NextResponse.json(
        { error: "Database temporarily unavailable. Please retry in a moment." },
        { status: 503 }
      );
    }
    return NextResponse.json(
      { error: "Unable to compare verses right now." },
      { status: 500 }
    );
  }
}
