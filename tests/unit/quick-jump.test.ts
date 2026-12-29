import { buildQuickJumpActions, clearRecentJumps, loadRecentJumps, RECENT_JUMPS_KEY, rememberJump } from "@/lib/quick-jump";

function localStorageFixture(raw?: string) {
  const items = new Map(raw === undefined ? [] : [[RECENT_JUMPS_KEY, raw]]);
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => { items.set(key, value); },
    removeItem: (key: string) => { items.delete(key); }
  };
}
const url = (href: string) => new URL(href, "https://shepherdstudy.test");

describe("instant quick-jump actions", () => {
  it.each([
    ["1 Cor 10:13", "1 Corinthians 10:13", "/passage/1-corinthians/10"],
    ["Psalm 23", "Psalms 23", "/passage/psalms/23"],
    ["Rom 8", "Romans 8", "/passage/romans/8"]
  ])("canonicalizes %s and offers reading, comparison, interlinear, and study", (input, reference, path) => {
    const actions = buildQuickJumpActions(input);
    expect(actions.map((action) => action.label)).toEqual([`Open ${reference}`, `Compare ${reference}`, `Interlinear ${reference}`, `Study ${reference}`]);
    expect(url(actions[0].href).pathname).toBe(path);
    expect(url(actions[0].href).searchParams.get("translation")).toBe("web");
    if (input.includes(":")) expect(url(actions[0].href).searchParams.get("ref")).toBe(reference);
    for (const [index, path] of [[1, "/compare"], [2, "/word-lens"], [3, "/study"]] as const) {
      expect(url(actions[index].href).pathname).toBe(path);
      expect(url(actions[index].href).searchParams.get("ref")).toBe(reference);
    }
  });

  it.each([
    ["cor", ["Open 1 Corinthians 1", "Open 2 Corinthians 1"]],
    ["ps", ["Open Psalms 1"]], ["ephes", ["Open Ephesians 1"]]
  ])("matches book prefix %s, including numbered books", (query, expected) => {
    const actions = buildQuickJumpActions(query);
    expect(actions.map((action) => action.label)).toEqual(expected);
    expect(actions.every((action) => /\/1\?translation=web$/.test(action.href))).toBe(true);
  });

  it.each(["G26", "H2617", "g26"])("opens the lexicon and Scripture search for %s", (code) => {
    const actions = buildQuickJumpActions(code);
    expect(actions).toHaveLength(2);
    expect(actions[0].label).toBe(`Open Lexicon & Concordance (${code.toUpperCase()})`);
    expect(actions[0].href).toBe(`/word-analytics?query=${code.toUpperCase()}`);
    expect(actions[1].href).toBe(`/search?q=${code.toUpperCase()}&translation=web`);
  });

  it.each(["shepherd", "chesed", "love & mercy", "<script>alert(1)</script>"])("offers encoded keyword, lexicon, explorer, and Study actions for %s", (query) => {
    const actions = buildQuickJumpActions(query);
    expect(actions.map((action) => action.id)).toEqual(["search", "lexicon", "explore", "study"]);
    expect(url(actions[0].href).searchParams.get("q")).toBe(query);
    expect(url(actions[1].href).pathname).toBe("/word-analytics");
    expect(url(actions[1].href).searchParams.get("q")).toBe(query);
    expect(actions[2].href).toBe("/explore");
    expect(url(actions[3].href).searchParams.get("prompt")).toBe(query);
  });

  it("searches invalid chapter references instead of constructing broken reading links", () => {
    expect(buildQuickJumpActions("Romans 99")[0].href).toBe("/search?q=Romans+99&translation=web");
  });

  it("returns no redundant quick links for an empty query", () => {
    expect(buildQuickJumpActions("  ")).toEqual([]);
  });
});

describe("private recent jumps", () => {
  it("persists at most five jumps, deduplicates destinations, and puts the latest first", () => {
    const storage = localStorageFixture();
    for (const book of ["John", "Romans", "Genesis", "Psalms", "Luke", "Mark"]) rememberJump(buildQuickJumpActions(`${book} 1`)[0], storage);
    const john = buildQuickJumpActions("John 1")[0];
    rememberJump(john, storage);
    rememberJump({ ...john, label: "Read John again" }, storage);
    const recent = loadRecentJumps(storage);
    expect(recent).toHaveLength(5);
    expect(recent[0]).toMatchObject({ label: "Read John again", href: john.href });
    expect(new Set(recent.map((action) => action.href)).size).toBe(5);
    expect(recent[1].label).toBe("Open Mark 1");
    expect(storage.getItem(RECENT_JUMPS_KEY)).toContain("Read John again");
    clearRecentJumps(storage);
    expect(loadRecentJumps(storage)).toEqual([]);
  });

  it.each(["bad json", "null", "{}", "[null,42]", '[{"href":"/read"}]'])("ignores malformed storage: %s", (raw) => {
    expect(loadRecentJumps(localStorageFixture(raw))).toEqual([]);
  });

  it("opens Study without retaining the question in recent jumps", () => {
    const storage = localStorageFixture();
    const study = buildQuickJumpActions("a private question").find((action) => action.id === "study")!;
    rememberJump(study, storage);
    expect(loadRecentJumps(storage)).toEqual([]);
    expect(storage.getItem(RECENT_JUMPS_KEY)).not.toContain("private");
  });

  it("rejects script URLs, external destinations, and unrelated paths from storage", () => {
    const storage = localStorageFixture(JSON.stringify(["javascript:alert(1)", "//evil.test/read", "/\\evil.test/read", "/api/study", "/read/../unrelated", "https://evil.test/read", "/%2f/evil.test"].map((href) => ({ href, label: "Unsafe" }))));
    expect(loadRecentJumps(storage)).toEqual([]);
  });

  it("continues working when storage methods or the localStorage getter throw", () => {
    const fail = () => { throw new Error("Storage unavailable"); };
    const storage = { getItem: fail, setItem: fail, removeItem: fail };
    const action = buildQuickJumpActions("John 1")[0];
    expect(loadRecentJumps(storage)).toEqual([]);
    expect(rememberJump(action, storage)[0]).toMatchObject({ href: action.href });
    expect(() => clearRecentJumps(storage)).not.toThrow();
    vi.stubGlobal("window", { get localStorage() { throw new Error("SecurityError"); } });
    try {
      expect(loadRecentJumps()).toEqual([]);
      expect(() => rememberJump(action)).not.toThrow();
      expect(() => clearRecentJumps()).not.toThrow();
    } finally { vi.unstubAllGlobals(); }
  });
});
