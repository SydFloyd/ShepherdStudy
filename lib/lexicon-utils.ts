// The imported Strong's dictionary uses accents and older romanization spellings.
export function normalizeLexiconTransliteration(value: string) {
  return value.toLowerCase().replace(/ç/g, "s").normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "")
    .replace(/ow/g, "o").replace(/uw/g, "u").replace(/iy/g, "i");
}

export type DerivationSegment = { text: string; href?: string };

export function splitDerivationReferences(text: string): DerivationSegment[] {
  return text.split(/(\b[HG]\d{1,6}\b)/gi).filter(Boolean).map((part) => {
    if (!/^[HG]\d{1,6}$/i.test(part)) return { text: part };
    // Lexicon references are dictionary IDs, not five-digit UGNT token encodings.
    const strong = `${part[0].toUpperCase()}${Number(part.slice(1))}`;
    return { text: part, href: `/word-analytics?strong=${strong}` };
  });
}
