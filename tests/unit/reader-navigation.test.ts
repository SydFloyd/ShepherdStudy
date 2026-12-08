import { getScriptureEntryPath } from "@/lib/reader-navigation";

describe("Scripture-first entry navigation", () => {
  it.each([
    ["Psalm 23", "/passage/psalms/23"],
    ["Rom 8:28", "/passage/romans/8"],
    ["John 1:1-5", "/passage/john/1"],
    ["1 Cor 10:13", "/passage/1-corinthians/10"],
    ["2 Tim 3:16", "/passage/2-timothy/3"],
    ["1 Jn 4:8", "/passage/1-john/4"]
  ])(
    "opens %s in the chapter reader", (input, path) => {
      const result = getScriptureEntryPath(input, "esv")!;
      expect(result.startsWith(`${path}?`)).toBe(true);
      expect(result.endsWith("translation=esv")).toBe(true);
      expect(new URL(result, "http://localhost").searchParams.has("ref")).toBe(input.includes(":"));
    }
  );

  it.each(["shepherd", "G26", "H7225", "John 99", "John 1<script>"])("searches for %s", (input) => {
    expect(getScriptureEntryPath(input, "web")).toBe(`/search?${new URLSearchParams({ q: input, translation: "web" })}`);
  });

  it("normalizes non-local remote translations to web when routing keyword or Strong's searches", () => {
    expect(getScriptureEntryPath("shepherd", "dbs:ENGNASB")).toBe("/search?q=shepherd&translation=web");
    expect(getScriptureEntryPath("G26", "esv")).toBe("/search?q=G26&translation=web");
    expect(getScriptureEntryPath("1 Cor 10:13", "dbs:ENGNASB")).toBe(
      "/passage/1-corinthians/10?ref=1%20Corinthians%2010%3A13&translation=dbs%3AENGNASB"
    );
  });

  it("offers study questions on the front door and keeps /read focused on search", () => {
    const question = "What does John 1:1 mean?";
    expect(getScriptureEntryPath(question, "kjv", true)).toBe(`/study?${new URLSearchParams({ prompt: question, translation: "kjv" })}`);
    expect(getScriptureEntryPath(question, "kjv")).toContain("/search?");
    expect(getScriptureEntryPath("John 1", "web", true, true)).toContain("/study?prompt=John+1");
    expect(getScriptureEntryPath("   ", "web", true)).toBeNull();
  });
});
