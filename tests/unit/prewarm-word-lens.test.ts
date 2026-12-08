import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  buildTargets, expandChapters, parseArgs, parseCheckpoint, pendingTargets,
  runPrewarm, summarizeResults, targetKey, warmOne
} from "../../scripts/prewarm-word-lens-cache.mjs";
import type { Checkpoint, WarmResult } from "../../scripts/prewarm-word-lens-cache.mjs";

let temporary: string;
beforeEach(() => { temporary = mkdtempSync(join(tmpdir(), "shepherd-prewarm-")); });
afterEach(() => { vi.unstubAllGlobals(); rmSync(temporary, { recursive: true, force: true }); });
const options = (...args: string[]) => parseArgs(args, {});
const success = (ratio: number | null, cached = false): WarmResult => ({ ok: true, cached, targetMatchRatio: ratio });
const response = (ratio = 0.9, cached = false) => new Response(JSON.stringify({ cached, alignmentSummary: { targetMatchRatio: ratio } }));

describe("prewarmer arguments and offline targets", () => {
  it("preserves env defaults and original starter verses while allowing CLI overrides", () => {
    expect(buildTargets(options())).toHaveLength(60);
    expect(options()).toMatchObject({ baseUrl: "http://localhost:3000", translations: ["web", "kjv", "asv"], concurrency: 1, delayMs: 150, minMatchRatio: 0.8 });
    expect(parseArgs([], { PREWARM_BASE_URL: "http://localhost:4000/", PREWARM_TRANSLATIONS: "KJV,asv" })).toMatchObject({ baseUrl: "http://localhost:4000", translations: ["kjv", "asv"] });
    const parsed = parseArgs(["--base-url", "http://localhost:5000/", "--translations", "WEB,web,dbs:ENGNASB", "--references", "John 1:1,John 3:16", "--concurrency", "4", "--delay-ms", "0", "--checkpoint", "cache.json", "--report", "report.json", "--min-match-ratio", "0.7"], { PREWARM_BASE_URL: "http://unused", PREWARM_TRANSLATIONS: "asv" });
    expect(parsed).toMatchObject({ baseUrl: "http://localhost:5000", translations: ["web", "dbs:ENGNASB"], references: ["John 1:1", "John 3:16"], concurrency: 4, delayMs: 0, checkpoint: "cache.json", report: "report.json", minMatchRatio: 0.7 });
    expect(buildTargets(parsed)).toHaveLength(4);
  });

  it.each([
    ["--unknown"], ["--references"], ["--translations", ","], ["--concurrency", "0"], ["--concurrency", "5"],
    ["--concurrency", "1.5"], ["--delay-ms", "-1"], ["--delay-ms", "NaN"], ["--min-match-ratio", "1.1"],
    ["--preset", "unknown"], ["--base-url", "ftp://localhost"], ["--base-url", "http://user:secret@localhost"],
    ["--references", "John 3:99"], ["--checkpoint", "cache.json", "--report", "./cache.json"]
  ])("rejects invalid or unsafe arguments %j", (...args) => { expect(() => options(...args)).toThrow(); });

  it("expands all chapter numbers, including verses omitted from semantic indexing, and deduplicates targets", () => {
    expect(expandChapters(["Psalm 23"])).toEqual(Array.from({ length: 6 }, (_, index) => `Psalms 23:${index + 1}`));
    expect(expandChapters(["Acts 8"])).toContain("Acts 8:37");
    expect(expandChapters(["John 3"])).toHaveLength(36);
    expect(() => expandChapters(["John 22"])).toThrow();
    expect(() => expandChapters(["John 1:1"])).toThrow();
    const targets = buildTargets(options("--preset", "popular", "--chapters", "John 1", "--references", "John 1:1"));
    expect(targets).toHaveLength(127 * 3);
    expect(new Set(targets.map(targetKey)).size).toBe(targets.length);
    expect(targets).toContainEqual({ reference: "Romans 8:39", translation: "asv" });
  });

  it("dry-run prints targets without fetching or writing files", async () => {
    const fetch = vi.fn(() => { throw new Error("Network forbidden"); });
    vi.stubGlobal("fetch", fetch);
    const checkpoint = join(temporary, "checkpoint.json");
    const report = join(temporary, "report.json");
    const args = ["--dry-run", "--preset", "popular", "--base-url", "http://127.0.0.1:1", "--checkpoint", checkpoint, "--report", report];
    const log = vi.fn();
    const result = await runPrewarm(options(...args), { log });
    expect(result).toMatchObject({ total: 381, pending: 381, dryRun: true });
    expect(fetch).not.toHaveBeenCalled();
    expect(() => readFileSync(checkpoint)).toThrow();
    expect(() => readFileSync(report)).toThrow();
    expect(log).toHaveBeenCalledWith(expect.stringContaining("Total: 381"));
    expect(log).toHaveBeenCalledWith("John 1:51|web");
    expect(log).toHaveBeenCalledWith("Dry run: no requests or file writes made.");
  });
});

describe("resume and alignment reports", () => {
  it("skips only completed reference/translation pairs and rejects damaged checkpoints", () => {
    const targets = buildTargets(options("--references", "John 1:1", "--translations", "web,kjv"));
    const checkpoint: Checkpoint = { version: 1, completed: { "John 1:1|web": { ok: true, cached: true, targetMatchRatio: 0.9 } } };
    expect(pendingTargets(targets, parseCheckpoint(checkpoint))).toEqual([{ reference: "John 1:1", translation: "kjv" }]);
    for (const bad of [null, {}, { version: 2, completed: {} }, { version: 1, completed: [] }, { version: 1, completed: { "John 1:1|web": { ok: false } } }]) {
      expect(() => parseCheckpoint(bad)).toThrow();
    }
  });

  it("summarizes successes, failures, missing measurements, and strict low-coverage thresholds", () => {
    const targets = buildTargets(options("--references", "John 1:1,John 1:2", "--translations", "web,kjv,asv"));
    const results: Record<string, WarmResult> = {
      [targetKey(targets[0])]: success(1, true), [targetKey(targets[1])]: success(0.6),
      [targetKey(targets[2])]: success(0.8), [targetKey(targets[3])]: success(null),
      [targetKey(targets[4])]: { ok: false, status: 503, error: "Unavailable" }
    };
    expect(summarizeResults(targets, results, 0.8)).toMatchObject({ total: 6, cached: 1, generated: 3, failed: 1, pending: 1, qualitySamples: 3, missingAlignmentSummary: 1, lowCoverage: [{ ...targets[1], targetMatchRatio: 0.6 }] });
    expect(summarizeResults(targets, results, 0.8).averageTargetMatchRatio).toBeCloseTo(0.8);
    expect(summarizeResults(targets, {}, 0.8).averageTargetMatchRatio).toBeNull();
  });

  it("checkpoints successes atomically, retries failures on resume, and retains prior quality measurements", async () => {
    const checkpoint = join(temporary, "nested", "checkpoint.json");
    const report = join(temporary, "report.json");
    const parsed = options("--references", "John 1:1", "--translations", "web,kjv,asv", "--checkpoint", checkpoint, "--report", report, "--delay-ms", "0", "--concurrency", "2");
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      const { translation } = JSON.parse(init.body as string);
      return translation === "kjv" ? new Response('{"error":"Unavailable"}', { status: 503 }) : response(translation === "web" ? 0.5 : 1, translation === "web");
    });
    vi.stubGlobal("fetch", fetch);
    expect(await runPrewarm(parsed, { log: vi.fn() })).toMatchObject({ total: 3, cached: 1, generated: 1, failed: 1 });
    const saved = parseCheckpoint(JSON.parse(readFileSync(checkpoint, "utf8")));
    expect(Object.keys(saved.completed)).toEqual(expect.arrayContaining(["John 1:1|web", "John 1:1|asv"]));
    expect(saved.completed).not.toHaveProperty("John 1:1|kjv");
    fetch.mockClear().mockImplementation(async () => response(0.9));
    const previewLog = vi.fn();
    const savedText = readFileSync(checkpoint, "utf8");
    expect(await runPrewarm({ ...parsed, dryRun: true }, { log: previewLog })).toMatchObject({ skipped: 2, pending: 1 });
    expect(previewLog).toHaveBeenCalledWith("John 1:1|kjv");
    expect(previewLog).not.toHaveBeenCalledWith("John 1:1|web");
    expect(fetch).not.toHaveBeenCalled();
    expect(readFileSync(checkpoint, "utf8")).toBe(savedText);
    const resumed = await runPrewarm(parsed, { log: vi.fn() });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetch.mock.calls[0][1].body as string)).toEqual({ reference: "John 1:1", translation: "kjv" });
    expect(resumed).toMatchObject({ skipped: 2, cached: 1, generated: 2, failed: 0, lowCoverage: [{ reference: "John 1:1", translation: "web", targetMatchRatio: 0.5 }] });
    expect(JSON.parse(readFileSync(report, "utf8"))).toEqual(resumed);
  });

  it("fails closed on a corrupt checkpoint before any network request", async () => {
    const checkpoint = join(temporary, "bad.json");
    writeFileSync(checkpoint, "{bad");
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    await expect(runPrewarm(options("--checkpoint", checkpoint), { log: vi.fn() })).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("makes one full-cache request with only reference/translation and honors bounded concurrency", async () => {
    let active = 0; let peak = 0;
    const fetch = vi.fn(async () => {
      active += 1; peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1; return response();
    });
    vi.stubGlobal("fetch", fetch);
    const parsed = options("--references", "John 1:1,John 1:2", "--concurrency", "2", "--delay-ms", "0");
    await runPrewarm(parsed, { log: vi.fn() });
    expect(peak).toBe(2); expect(fetch).toHaveBeenCalledTimes(6);
    for (const [url, init] of fetch.mock.calls as unknown as [string, RequestInit][]) {
      expect(url).toBe("http://localhost:3000/api/word-lens");
      expect(Object.keys(JSON.parse(init.body as string)).sort()).toEqual(["reference", "translation"]);
      expect(init.headers).toEqual({ "Content-Type": "application/json" });
    }
  });

  it("retries 429 once, continues after connection errors, and reports failure", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response('{"error":"Rate limited"}', { status: 429, headers: { "Retry-After": "0" } }))
      .mockResolvedValueOnce(response()).mockRejectedValueOnce(new Error("Connection refused"));
    vi.stubGlobal("fetch", fetch);
    const parsed = options("--references", "John 1:1", "--translations", "web,kjv", "--delay-ms", "0");
    expect(await runPrewarm(parsed, { log: vi.fn() })).toMatchObject({ generated: 1, failed: 1 });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("stops scheduling on interruption and preserves completed work for resuming", async () => {
    const checkpoint = join(temporary, "interrupted.json");
    const controller = new AbortController();
    const fetch = vi.fn(async () => { controller.abort(); return response(); });
    vi.stubGlobal("fetch", fetch);
    const parsed = options("--references", "John 1:1", "--checkpoint", checkpoint, "--delay-ms", "0");
    expect(await runPrewarm(parsed, { signal: controller.signal, log: vi.fn() })).toMatchObject({ generated: 1, pending: 2, interrupted: true });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(Object.keys(parseCheckpoint(JSON.parse(readFileSync(checkpoint, "utf8"))).completed)).toEqual(["John 1:1|web"]);
    fetch.mockClear().mockImplementation(async () => response());
    expect(await runPrewarm(parsed, { log: vi.fn() })).toMatchObject({ skipped: 1, generated: 3, pending: 0 });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("does not treat malformed success JSON or out-of-range quality as measured coverage", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response("invalid")).mockResolvedValueOnce(response(2)));
    expect(await warmOne("http://localhost:3000", { reference: "John 1:1", translation: "web" })).toMatchObject({ ok: false });
    expect(await warmOne("http://localhost:3000", { reference: "John 1:1", translation: "web" })).toMatchObject({ ok: true, targetMatchRatio: null });
  });
});
