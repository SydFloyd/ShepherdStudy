import { readFileSync, writeFileSync, mkdirSync, renameSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

export const DEFAULT_REFERENCES = [
  "Genesis 1:1", "Genesis 1:2", "Psalm 23:1", "Psalm 23:4", "Proverbs 3:5",
  "Isaiah 53:5", "Matthew 5:3", "Matthew 6:33", "John 1:1", "John 1:14",
  "John 3:16", "John 14:6", "Romans 8:28", "Romans 12:2", "1 Corinthians 13:4",
  "Ephesians 2:8", "Philippians 4:6", "Hebrews 11:1", "James 1:5", "1 Peter 5:7"
];
export const POPULAR_CHAPTERS = ["Genesis 1", "Psalm 23", "John 1", "Romans 8"];

// The bundled corpus has all 1,189 English chapter boundaries. Take the maximum
// verse number, not the number of indexed rows: four numbered verses are absent
// from the semantic corpus. Expansion must still include those verse numbers.
const metadata = JSON.parse(readFileSync(new URL("../data/semantic/verse-meta.json", import.meta.url), "utf8"));
const chapterCounts = new Map();
for (const [book, chapter, verse] of metadata.verses) {
  const key = `${metadata.books[book]} ${chapter}`;
  chapterCounts.set(key, Math.max(chapterCounts.get(key) ?? 0, verse));
}

const csv = (value) => [...new Set(value.split(",").map((item) => item.trim()).filter(Boolean))];
function canonicalLocation(value, verseRequired) {
  const match = /^(.*?)\s+(\d+)(?::(\d+))?$/.exec(value.trim());
  const name = match?.[1].replace(/^Psalm$/i, "Psalms");
  const book = metadata.books.find((item) => item.toLowerCase() === name?.toLowerCase());
  const chapter = Number(match?.[2]);
  const verse = match?.[3] === undefined ? null : Number(match[3]);
  const count = chapterCounts.get(`${book} ${chapter}`);
  if (!book || !count || (verseRequired ? !verse || verse > count : verse !== null)) {
    throw new Error(`Invalid ${verseRequired ? "verse reference" : "chapter"}: ${value}. Use a full book name and ${verseRequired ? "chapter:verse" : "chapter"}.`);
  }
  return { chapter: `${book} ${chapter}`, verse, count };
}

export function expandChapters(chapters) {
  return chapters.flatMap((value) => {
    const { chapter, count } = canonicalLocation(value, false);
    return Array.from({ length: count }, (_, index) => `${chapter}:${index + 1}`);
  });
}

export function parseArgs(args, env = process.env) {
  const options = {
    baseUrl: env.PREWARM_BASE_URL?.trim() || "http://localhost:3000",
    translations: csv(env.PREWARM_TRANSLATIONS || "web,kjv,asv"),
    references: [], chapters: [], preset: null, concurrency: 1, delayMs: 150,
    checkpoint: null, report: null, minMatchRatio: 0.8, dryRun: false, help: false
  };
  const flags = {
    "--base-url": "baseUrl", "--translations": "translations", "--references": "references",
    "--chapters": "chapters", "--preset": "preset", "--concurrency": "concurrency",
    "--delay-ms": "delayMs", "--checkpoint": "checkpoint", "--report": "report",
    "--min-match-ratio": "minMatchRatio"
  };
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index];
    if (flag === "--dry-run") { options.dryRun = true; continue; }
    if (flag === "--help") { options.help = true; continue; }
    const key = flags[flag];
    if (!key) throw new Error(`Unknown option: ${flag}`);
    const value = args[++index];
    if (!value?.trim() || value.startsWith("--")) throw new Error(`Missing value for ${flag}`);
    options[key] = ["translations", "references", "chapters"].includes(key) ? csv(value) : value;
  }
  const baseUrl = new URL(options.baseUrl);
  if (!["http:", "https:"].includes(baseUrl.protocol) || baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash) {
    throw new Error("--base-url must be an HTTP(S) application URL without credentials, query, or fragment.");
  }
  options.baseUrl = baseUrl.href.replace(/\/+$/, "");
  for (const [key, min, max] of [["concurrency", 1, 4], ["delayMs", 0, Number.MAX_SAFE_INTEGER], ["minMatchRatio", 0, 1]]) {
    const value = Number(options[key]);
    if (!Number.isFinite(value) || value < min || value > max || (key !== "minMatchRatio" && !Number.isSafeInteger(value))) {
      throw new Error(`Invalid ${key}: expected ${key === "minMatchRatio" ? "a number" : "an integer"} from ${min} to ${max}.`);
    }
    options[key] = value;
  }
  options.translations = [...new Set(options.translations.map((item) => item.startsWith("dbs:") ? item : item.toLowerCase()))];
  if (!options.translations.length || options.translations.some((item) => !/^(?:[a-z][a-z0-9-]*|dbs:[A-Za-z0-9_-]+)$/.test(item))) {
    throw new Error("--translations must contain Bible translation IDs, such as web,kjv,asv.");
  }
  if (options.preset !== null && options.preset !== "popular") throw new Error("Unknown preset. Use --preset popular.");
  const targeting = args.some((arg) => ["--references", "--chapters", "--preset"].includes(arg));
  if (!targeting) options.references = [...DEFAULT_REFERENCES];
  options.references = [...new Set(options.references.map((value) => {
    const { chapter, verse } = canonicalLocation(value, true);
    return `${chapter}:${verse}`;
  }))];
  if (options.checkpoint && options.report && resolve(options.checkpoint) === resolve(options.report)) {
    throw new Error("Checkpoint and report must use different files.");
  }
  return options;
}

export function buildTargets(options) {
  const references = [...new Set([
    ...options.references,
    ...expandChapters([...options.chapters, ...(options.preset === "popular" ? POPULAR_CHAPTERS : [])])
  ])];
  if (!references.length) throw new Error("No verses selected.");
  return references.flatMap((reference) => options.translations.map((translation) => ({ reference, translation })));
}
export const targetKey = ({ reference, translation }) => `${reference}|${translation}`;
export const pendingTargets = (targets, checkpoint) => targets.filter((target) => !Object.hasOwn(checkpoint.completed, targetKey(target)));

export function parseCheckpoint(value) {
  if (!value || value.version !== 1 || !value.completed || typeof value.completed !== "object" || Array.isArray(value.completed)) {
    throw new Error("Invalid checkpoint: expected version 1 and a completed object.");
  }
  for (const [key, result] of Object.entries(value.completed)) {
    if (!key.includes("|") || !result || result.ok !== true || typeof result.cached !== "boolean" ||
        (result.targetMatchRatio !== null && (!Number.isFinite(result.targetMatchRatio) || result.targetMatchRatio < 0 || result.targetMatchRatio > 1))) {
      throw new Error(`Invalid checkpoint result: ${key}`);
    }
  }
  return value;
}

export function summarizeResults(targets, results, minMatchRatio) {
  const summary = { total: targets.length, cached: 0, generated: 0, failed: 0, pending: 0,
    qualitySamples: 0, missingAlignmentSummary: 0, averageTargetMatchRatio: null, lowCoverage: [] };
  let ratioSum = 0;
  for (const target of targets) {
    const result = results[targetKey(target)];
    if (!result) { summary.pending += 1; continue; }
    if (!result.ok) { summary.failed += 1; continue; }
    summary[result.cached ? "cached" : "generated"] += 1;
    const ratio = result.targetMatchRatio;
    if (!Number.isFinite(ratio) || ratio < 0 || ratio > 1) { summary.missingAlignmentSummary += 1; continue; }
    summary.qualitySamples += 1;
    ratioSum += ratio;
    if (ratio < minMatchRatio) summary.lowCoverage.push({ ...target, targetMatchRatio: ratio });
  }
  if (summary.qualitySamples) summary.averageTargetMatchRatio = ratioSum / summary.qualitySamples;
  return summary;
}

function readCheckpoint(file) {
  if (!file) return { version: 1, completed: {} };
  try { return parseCheckpoint(JSON.parse(readFileSync(file, "utf8"))); }
  catch (error) { if (error.code === "ENOENT") return { version: 1, completed: {} }; throw error; }
}
function writeJson(file, value) {
  mkdirSync(dirname(resolve(file)), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  renameSync(temporary, file);
}

export async function warmOne(baseUrl, target, signal) {
  // Server-side AI_* settings choose the provider. Never transmit credentials,
  // inference URLs, or model overrides. This single call populates full AND map.
  const response = await fetch(`${baseUrl}/api/word-lens`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reference: target.reference, translation: target.translation }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(180_000)]) : AbortSignal.timeout(180_000)
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body || typeof body !== "object" || Array.isArray(body) || body.error) {
    const retryAfter = response.headers.get("retry-after");
    const seconds = retryAfter ? Number(retryAfter) : NaN;
    const wait = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter ?? "") - Date.now();
    return { ok: false, status: response.status, error: body?.error ?? "Invalid or unsuccessful response",
      retryAfterMs: Number.isFinite(wait) ? Math.max(0, Math.min(wait, 60_000)) : 1200 };
  }
  const ratio = body.alignmentSummary?.targetMatchRatio;
  return { ok: true, cached: body.cached === true,
    targetMatchRatio: Number.isFinite(ratio) && ratio >= 0 && ratio <= 1 ? ratio : null };
}

export async function runPrewarm(options, { signal, log = console.log } = {}) {
  const targets = buildTargets(options);
  const checkpoint = readCheckpoint(options.checkpoint);
  const pending = pendingTargets(targets, checkpoint);
  log(`Prewarm application: ${options.baseUrl}\nTotal: ${targets.length}; completed: ${targets.length - pending.length}; pending: ${pending.length}\nConcurrency: ${options.concurrency}; delay per worker: ${options.delayMs}ms`);
  if (options.dryRun) {
    for (const target of pending) log(`${targetKey(target)}`);
    log("Dry run: no requests or file writes made.");
    return { ...summarizeResults(targets, checkpoint.completed, options.minMatchRatio), skipped: targets.length - pending.length, dryRun: true };
  }
  const results = { ...checkpoint.completed };
  let cursor = 0;
  async function worker() {
    while (!signal?.aborted && cursor < pending.length) {
      const target = pending[cursor++];
      let result;
      try {
        result = await warmOne(options.baseUrl, target, signal);
        if (!result.ok && result.status === 429) {
          await sleep(result.retryAfterMs, undefined, { signal });
          result = await warmOne(options.baseUrl, target, signal);
        }
      } catch (error) { result = { ok: false, status: 0, error: error.message }; }
      results[targetKey(target)] = result;
      if (result.ok) {
        checkpoint.completed[targetKey(target)] = result;
        // Synchronous atomic replacement serializes concurrent worker completions.
        // A crash can only repeat an in-flight pair; failed pairs remain retryable.
        if (options.checkpoint) writeJson(options.checkpoint, checkpoint);
      }
      log(`${targetKey(target)} -> ${result.ok ? result.cached ? "CACHED" : "GENERATED" : `FAILED (${result.status}): ${result.error}`}`);
      if (cursor < pending.length && !signal?.aborted) await sleep(options.delayMs, undefined, { signal }).catch(() => {});
    }
  }
  await Promise.all(Array.from({ length: Math.min(options.concurrency, pending.length) }, worker));
  const summary = { ...summarizeResults(targets, results, options.minMatchRatio),
    skipped: targets.length - pending.length, minMatchRatio: options.minMatchRatio, interrupted: signal?.aborted ?? false,
    failures: targets.flatMap((target) => results[targetKey(target)]?.ok === false ? [{ ...target, ...results[targetKey(target)] }] : []) };
  if (options.report) writeJson(options.report, summary);
  log(JSON.stringify(summary, null, 2));
  return summary;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log("Prewarm Interlinear full + map caches via the running app's server-side AI_* configuration.\n" +
      "--base-url <url> --translations <csv> --references <csv> --chapters <csv>\n" +
      "--preset popular --concurrency <1..4> --delay-ms <n> --checkpoint <file>\n" +
      "--report <file> --min-match-ratio <0..1> --dry-run\n" +
      "Defaults: PREWARM_BASE_URL or http://localhost:3000; PREWARM_TRANSLATIONS or web,kjv,asv;\n" +
      "20 starter verses, concurrency 1, delay 150ms, minimum match ratio 0.8.\n" +
      "Chapter/reference lists use full book names. Popular: Genesis 1, Psalm 23, John 1, Romans 8.");
    return;
  }
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    const summary = await runPrewarm(options, { signal: controller.signal });
    process.exitCode = summary.interrupted ? 130 : summary.failed ? 1 : 0;
  } finally {
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
