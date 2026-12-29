import { headers } from "next/headers";

import { PassageVersionSelect } from "@/components/passage-version-select";
import { PassageReader } from "@/components/passage-reader";
import {
  BibleSourceInfo,
  bibleTranslationIdSchema,
  DEFAULT_BIBLE_TRANSLATION,
  isDbsTranslation,
  resolveBibleBookCandidates
} from "@/lib/bible";
import { consumeDbsReadRateLimit } from "@/lib/scripture-rate-limit";
import { getChapterFromBible } from "@/lib/bible-provider";
import { getBibleBook } from "@/lib/bible-books";
import { EsvDisplayBudget, toEsvDisplaySelection } from "@/lib/esv-compliance";
import {
  BibleProviderError,
  getBibleProviderPublicError
} from "@/lib/bible-provider-error";
import {
  buildPassagePath,
  parseBookSlug,
  parseScriptureReference
} from "@/lib/scripture";

type PageProps = {
  params: Promise<{
    book: string;
    chapter: string;
  }>;
  searchParams: Promise<{
    ref?: string | string[];
    translation?: string | string[];
    parallel?: string | string[];
  }>;
};

function firstQueryValue(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) {
    return value[0];
  }
  return value;
}

function replaceBookInReference(
  originalRef: string,
  candidateBook: string
): string {
  const parsed = parseScriptureReference(originalRef);
  if (!parsed) {
    return originalRef;
  }

  return originalRef.replace(parsed.book, candidateBook);
}

type ChapterFetchResult = {
  data: {
    reference: string;
    translationName: string;
    source: BibleSourceInfo;
    verses: Array<{
      verse: number;
      paragraph: number;
      text: string;
      notes: Array<{
        kind: "footnote" | "crossref";
        caller: string | null;
        text: string;
      }>;
    }>;
  } | null;
  resolvedBook?: string;
  error?: string;
};

async function getChapter(
  books: string[],
  chapter: number,
  translation: string
): Promise<ChapterFetchResult> {
  let chapterResult: Awaited<ReturnType<typeof getChapterFromBible>>;
  try {
    chapterResult = await getChapterFromBible({
      books,
      chapter,
      translation
    });
  } catch (error) {
    return {
      data: null,
      error:
        error instanceof BibleProviderError
          ? getBibleProviderPublicError(error).message
          : "Unable to load this chapter right now."
    };
  }

  if (!chapterResult.data) {
    return {
      data: null,
      error: chapterResult.error
    };
  }

  return {
    resolvedBook: chapterResult.resolvedBook,
    data: {
      reference: chapterResult.data.reference,
      translationName: chapterResult.data.translationName,
      source: chapterResult.data.source!,
      verses: chapterResult.data.verses
    }
  };
}

export default async function PassagePage({ params, searchParams }: PageProps) {
  const resolvedParams = await params;
  const resolvedSearchParams = await searchParams;
  const chapter = Number(resolvedParams.chapter);
  if (!Number.isInteger(chapter) || chapter < 1) {
    return (
      <section className="card">
        <h1>Invalid chapter</h1>
        <p className="muted">The chapter in this link is not valid.</p>
      </section>
    );
  }

  const book = parseBookSlug(resolvedParams.book);
  const ref = firstQueryValue(resolvedSearchParams.ref);
  const bookCandidates = resolveBibleBookCandidates(book);
  const queryBookCandidates = ref
    ? (() => {
        const parsedRef = parseScriptureReference(ref);
        return parsedRef ? resolveBibleBookCandidates(parsedRef.book) : [];
      })()
    : [];
  const allCandidates = Array.from(
    new Set([book, ...bookCandidates, ...queryBookCandidates])
  ).filter(Boolean);
  const requestedTranslation = firstQueryValue(
    resolvedSearchParams.translation
  );
  const parsedTranslation = bibleTranslationIdSchema.safeParse(
    requestedTranslation ?? DEFAULT_BIBLE_TRANSLATION
  );
  const translation = parsedTranslation.success
    ? parsedTranslation.data
    : DEFAULT_BIBLE_TRANSLATION;
  if (isDbsTranslation(translation)) {
    const rateLimit = await consumeDbsReadRateLimit({
      headers: await headers()
    });
    if (!rateLimit.allowed) {
      return (
        <section className="card">
          <div className="passagePanelHeader">
            <h1>Too many Bible text requests</h1>
            <PassageVersionSelect currentValue={translation} />
          </div>
          <p className="muted">
            Please wait a few minutes, then try opening this chapter again.
          </p>
        </section>
      );
    }
  }
  const chapterResult = await getChapter(allCandidates, chapter, translation);
  const chapterData = chapterResult.data;
  const highlightedBook = chapterResult.resolvedBook ?? book;

  if (!chapterData) {
    return (
      <section className="card">
        <div className="passagePanelHeader">
          <h1>Passage unavailable</h1>
          <PassageVersionSelect currentValue={translation} />
        </div>
        <p className="muted">
          {chapterResult.error ??
            "Could not load this chapter from the selected Bible edition."}
        </p>
        {allCandidates.length > 1 ? (
          <div>
            <p>Did you mean one of these books?</p>
            <ul>
              {allCandidates.slice(0, 5).map((candidate) => {
                const candidateRef = ref
                  ? replaceBookInReference(ref, candidate)
                  : `${candidate} ${chapter}`;
                const path = buildPassagePath(candidateRef, translation);

                return (
                  <li key={candidate}>
                    {path ? (
                      <a href={path}>{candidate}</a>
                    ) : (
                      <span>{candidate}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
      </section>
    );
  }

  const selectedRef = ref ? parseScriptureReference(ref) : null;
  const highlightRange =
    selectedRef &&
    getBibleBook(selectedRef.book)?.name === getBibleBook(highlightedBook)?.name &&
    selectedRef.chapter === chapter
      ? {
          start: selectedRef.verseStart ?? 1,
          end: selectedRef.verseEnd ?? selectedRef.verseStart ?? Number.MAX_SAFE_INTEGER
        }
      : null;

  const parsedParallel = bibleTranslationIdSchema.safeParse(firstQueryValue(resolvedSearchParams.parallel));
  const parallelTranslation = parsedParallel.success && parsedParallel.data !== translation ? parsedParallel.data : undefined;
  let parallelData: ChapterFetchResult["data"] = null;
  let parallelError: string | undefined;
  if (parallelTranslation) {
    // A page with two DBS columns uses the same read authorization as its primary.
    const allowed = !isDbsTranslation(parallelTranslation) || isDbsTranslation(translation) ||
      (await consumeDbsReadRateLimit({ headers: await headers() })).allowed;
    if (allowed) {
      const result = await getChapter(allCandidates, chapter, parallelTranslation);
      parallelData = result.data;
      parallelError = result.data ? undefined : result.error ?? "Could not load this chapter from the selected Bible edition.";
    } else {
      parallelError = "Too many Bible text requests. Please wait a few minutes before loading this parallel chapter.";
    }
  }

  // The provider enforces the primary chapter's limits. Reserve its quotation
  // again here so both columns and any repeated drawer verse share one page budget.
  const budget = new EsvDisplayBudget();
  const esvSelection = toEsvDisplaySelection({
    translation: chapterData.source.translation, source: chapterData.source,
    reference: chapterData.reference, verses: chapterData.verses
  });
  let allowRepeatedEsv = true;
  try {
    const primaryReserved = await budget.reserve(esvSelection);
    if (!primaryReserved) return <section className="card">
      <h1>Passage unavailable</h1>
      <p>The ESV chapter exceeds the per-page quotation limits. Choose another translation.</p>
      <PassageVersionSelect currentValue={translation} />
    </section>;
    const parallelSelection = parallelData ? toEsvDisplaySelection({
      translation: parallelData.source.translation, source: parallelData.source,
      reference: parallelData.reference, verses: parallelData.verses
    }) : null;
    if (parallelSelection && !await budget.reserve(parallelSelection)) {
      parallelData = null;
      parallelError = "The parallel ESV chapter exceeds the per-page quotation limits. Choose another translation.";
    } else {
      const displayedEsv = esvSelection ?? parallelSelection;
      if (displayedEsv && primaryReserved) {
        allowRepeatedEsv = await budget.reserve({ bookOrder: displayedEsv.bookOrder, verseCount: 1 });
      }
    }
  } catch {
    allowRepeatedEsv = false;
    if (parallelData?.source.provider === "esv") {
      parallelData = null;
      parallelError = "Unable to verify the ESV quotation allowance. Choose another parallel translation or retry.";
    }
  }

  return (
    <PassageReader
      key={`${highlightedBook}-${chapter}-${chapterData.source.translation}-${parallelTranslation ?? ""}-${ref ?? ""}`}
      book={highlightedBook}
      chapter={chapter}
      data={chapterData}
      parallelData={parallelData}
      parallelTranslation={parallelTranslation}
      parallelError={parallelError}
      highlightRange={highlightRange}
      allowRepeatedEsv={allowRepeatedEsv}
    />
  );
}
