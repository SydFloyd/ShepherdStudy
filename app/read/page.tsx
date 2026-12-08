import { BibleDirectory } from "@/components/bible-directory";
import { bibleTranslationIdSchema, DEFAULT_BIBLE_TRANSLATION } from "@/lib/bible";

export default async function ReadPage({ searchParams }: {
  searchParams: Promise<{ translation?: string | string[] }>;
}) {
  const { translation } = await searchParams;
  const parsed = bibleTranslationIdSchema.safeParse(Array.isArray(translation) ? translation[0] : translation);
  return <BibleDirectory initialTranslation={parsed.success ? parsed.data : DEFAULT_BIBLE_TRANSLATION} />;
}
