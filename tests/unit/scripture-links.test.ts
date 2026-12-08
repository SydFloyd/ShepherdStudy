import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";

import { buildPassagePath, extractScriptureReferencesFromText, tokenizeScriptureReferences } from "@/lib/scripture";

describe("safe cross-reference link tokenization", () => {
  it("preserves every character, including abbreviated and repeated references", () => {
    const note = "See Jn. 1:1–3; compare Gen. 1:1. Again: John 1:1.";
    const tokens = tokenizeScriptureReferences(note);
    expect(tokens.map((token) => token.text).join("")).toBe(note);
    expect(tokens.filter((token) => token.reference)).toEqual([
      { text: "Jn. 1:1–3", reference: "John 1:1-3" },
      { text: "Gen. 1:1", reference: "Genesis 1:1" },
      { text: "John 1:1", reference: "John 1:1" }
    ]);
  });

  it("links verse and chapter continuations without swallowing punctuation", () => {
    const note = "John 3:16, 18; 4:1-2, 3 and 1 Peter 2:9. Psalms 23, 27 and 91.";
    const tokens = tokenizeScriptureReferences(note);
    expect(tokens.map((token) => token.text).join("")).toBe(note);
    expect(tokens.flatMap((token) => token.reference ? [token.reference] : [])).toEqual([
      "John 3:16", "John 3:18", "John 4:1-2", "John 4:3", "1 Peter 2:9", "Psalms 23", "Psalms 27", "Psalms 91"
    ]);
    expect(extractScriptureReferencesFromText(note).references).toContain("John 4:3");
  });

  it("builds only internal passage links and preserves the translation", () => {
    const tokens = tokenizeScriptureReferences("Rom 8:28 and Psalm 23:1.");
    const paths = tokens.filter((token) => token.reference).map((token) => buildPassagePath(token.reference!, "dbs:ENGNASB"));
    expect(paths).toEqual([
      "/passage/romans/8?ref=Romans%208%3A28&translation=dbs%3AENGNASB",
      "/passage/psalms/23?ref=Psalms%2023%3A1&translation=dbs%3AENGNASB"
    ]);
  });

  it.each(["", "No reference here.", "John 99:1; Genesis 0:1; John 1:0; John 1:5-2; John 1:1oops; xJohn 1:1; John 1234:1."])(
    "keeps non-reference or invalid content as plain text: %s", (note) => {
      const tokens = tokenizeScriptureReferences(note);
      expect(tokens.map((token) => token.text).join("")).toBe(note);
      expect(tokens.some((token) => token.reference)).toBe(false);
    }
  );

  it("renders untrusted markup and URL schemes as escaped text", () => {
    const note = '<script>alert(1)</script> javascript:alert(1) <img src=x onerror="alert(1)"> John 1:1';
    const tokens = tokenizeScriptureReferences(note);
    const html = renderToStaticMarkup(createElement("p", null, ...tokens.map((token, index) => token.reference
      ? createElement("a", { key: index, href: buildPassagePath(token.reference, "web")! }, token.text)
      : token.text)));
    expect(tokens.map((token) => token.text).join("")).toBe(note);
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).not.toContain('href="javascript:');
    expect(html).toContain('href="/passage/john/1?ref=John%201%3A1&amp;translation=web"');
  });
});
