export type Target = { reference: string; translation: string };
export type WarmResult = { ok: true; cached: boolean; targetMatchRatio: number | null }
  | { ok: false; status: number; error: string; retryAfterMs?: number };
export type Checkpoint = { version: 1; completed: Record<string, Extract<WarmResult, { ok: true }>> };
export type PrewarmOptions = {
  baseUrl: string; translations: string[]; references: string[]; chapters: string[];
  preset: string | null; concurrency: number; delayMs: number; checkpoint: string | null;
  report: string | null; minMatchRatio: number; dryRun: boolean; help: boolean;
};
export type Summary = {
  total: number; cached: number; generated: number; failed: number; pending: number;
  qualitySamples: number; missingAlignmentSummary: number; averageTargetMatchRatio: number | null;
  lowCoverage: Array<Target & { targetMatchRatio: number }>;
};
export const DEFAULT_REFERENCES: string[];
export const POPULAR_CHAPTERS: string[];
export function parseArgs(args: string[], env?: Record<string, string | undefined>): PrewarmOptions;
export function expandChapters(chapters: string[]): string[];
export function buildTargets(options: PrewarmOptions): Target[];
export function targetKey(target: Target): string;
export function pendingTargets(targets: Target[], checkpoint: Checkpoint): Target[];
export function parseCheckpoint(value: unknown): Checkpoint;
export function summarizeResults(targets: Target[], results: Record<string, WarmResult>, minMatchRatio: number): Summary;
export function warmOne(baseUrl: string, target: Target, signal?: AbortSignal): Promise<WarmResult>;
export function runPrewarm(options: PrewarmOptions, dependencies?: { signal?: AbortSignal; log?: (message: string) => void }): Promise<Summary & { skipped: number; dryRun?: boolean; interrupted?: boolean }>;
