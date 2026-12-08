import { getScriptureEntryPath } from "@/lib/reader-navigation";

describe("Scripture-first entry navigation", () => {
  it.each([["Psalm 23", "/passage/psalms/23"], ["Rom 8:28", "/passage/romans/8"], ["John 1:1-5", "/passage/john/1"]])(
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

  it("offers study questions on the front door and keeps /read focused on search", () => {
    const question = "What does John 1:1 mean?";
    expect(getScriptureEntryPath(question, "kjv", true)).toBe(`/study?${new URLSearchParams({ prompt: question, translation: "kjv" })}`);
    expect(getScriptureEntryPath(question, "kjv")).toContain("/search?");
    expect(getScriptureEntryPath("John 1", "web", true, true)).toContain("/study?prompt=John+1");
    expect(getScriptureEntryPath("   ", "web", true)).toBeNull();
  });
});
