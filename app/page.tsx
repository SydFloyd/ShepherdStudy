import { ScriptureHome } from "@/components/scripture-home";
import { bibleTranslationIdSchema, DEFAULT_BIBLE_TRANSLATION } from "@/lib/bible";

export default async function HomePage({ searchParams }: {
  searchParams: Promise<{ translation?: string | string[] }>;
}) {
  const { translation } = await searchParams;
  const parsed = bibleTranslationIdSchema.safeParse(Array.isArray(translation) ? translation[0] : translation);
  return <ScriptureHome initialTranslation={parsed.success ? parsed.data : DEFAULT_BIBLE_TRANSLATION} />;
}
