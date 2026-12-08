const verses = [
  { book: "Genesis", chapter: 1, verse: 1, text: "In the beginning, God created the heavens and the earth." },
  { book: "John", chapter: 1, verse: 1, text: "In the beginning was the Word, and the Word was with God, and the Word was God." },
  { book: "John", chapter: 1, verse: 2, text: "The same was in the beginning with God." },
  { book: "John", chapter: 1, verse: 3, text: "All things were made through him." },
  { book: "John", chapter: 1, verse: 1, translation: "kjv", text: "In the beginning was the Word, and the Word was with God, and the Word was God." },
  { book: "John", chapter: 1, verse: 2, translation: "kjv", text: "The same was in the beginning with God." },
  { book: "John", chapter: 1, verse: 3, translation: "kjv", text: "All things were made by him; and without him was not any thing made that was made." },
  { book: "John", chapter: 3, verse: 16, text: "For God so loved the world, that he gave his one and only Son." },
  { book: "Romans", chapter: 5, verse: 8, text: "But God commends his own love toward us, in that while we were yet sinners, Christ died for us." }
];

// The Playwright server uses the normal page and route handlers with local verse fixtures.
globalThis.prisma ??= {
  bibleVerse: {
    async findMany({ where }) {
      const targets = where.OR ?? [where];
      return verses.filter((row) => (row.translation ?? "web") === where.translation && targets.some((target) => (
        row.book === target.book && row.chapter === target.chapter &&
        (target.verse === undefined || row.verse === target.verse)
      ))).map((row) => ({ ...row, paragraph: 1 }));
    }
  },
  bibleFootnote: {
    async findMany({ where }) {
      return where.translation === "web" && where.book === "Genesis" && where.chapter === 1
        ? [{ verse: 1, kind: "crossref", caller: null, text: "See John 1:1." }]
        : [];
    }
  }
};
