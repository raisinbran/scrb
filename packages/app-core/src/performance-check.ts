import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Pure decision logic for the first-run benchmark (slice A1). Nothing here times anything or
 * starts a tool; the runner (A2) feeds measured real-time factors in. RTF = processing time ÷
 * audio time, so lower is faster.
 */

export const CHECK_VERSION = 1;
/** Live text needs headroom: a meeting has two live tracks. Provisional until calibrated. */
export const LIVE_RTF_LIMIT = 0.4;
/** A GPU run must beat the best CPU run by this fraction, or the CPU setting is kept. */
export const GPU_MARGIN = 0.2;
/** Tie margin: results within this fraction count as equal, and the smaller setting wins. */
export const TIE_MARGIN = 0.05;

/** Everything that, when it changes, makes an old result untrustworthy. */
export interface FingerprintInput {
  toolVersions: string;
  modelVersions: string;
  cpuModel: string;
  cores: number;
  memoryBytes: number;
  gpuName: string;
  gpuDriver: string;
}

export function fingerprintOf(input: FingerprintInput): string {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex').slice(0, 32);
}

export interface WhisperRun {
  useGpu: boolean;
  threads: number;
  rtf: number;
}
export interface LiveRun extends WhisperRun {
  /** Which live model was timed, with two simultaneous streams. */
  model: 'baseline' | 'accurate';
}
export interface SherpaRun {
  threads: number;
  rtf: number;
}

/** Stages that did not finish are simply empty; the resolver keeps its fixed rule for them. */
export interface Measurements {
  live: LiveRun[];
  final: WhisperRun[];
  sherpa: SherpaRun[];
  /** True only when the very first probe did not finish inside its budget. */
  stage1TimedOut: boolean;
}

/** What the check decided. A missing field means "no measurement; use the fixed rule". */
export interface CheckChoice {
  live?: boolean;
  liveThreads?: number;
  liveGpu?: boolean;
  liveModel?: 'baseline' | 'accurate';
  finalThreads?: number;
  finalGpu?: boolean;
  sherpaThreads?: number;
  /** The PC is too slow for anything but Fast. */
  slow?: boolean;
}

export interface CheckResult {
  version: number;
  fingerprint: string;
  checkedAt: string;
  choice: CheckChoice;
}

const usable = (rtf: number) => Number.isFinite(rtf) && rtf > 0;

/** Lowest RTF wins; results within TIE_MARGIN of the best count as equal and the fewest threads win. */
function best<T extends { rtf: number; threads: number }>(runs: T[]): T | undefined {
  const ok = runs.filter((r) => usable(r.rtf) && Number.isInteger(r.threads) && r.threads >= 1);
  if (ok.length === 0) return undefined;
  const fastest = Math.min(...ok.map((r) => r.rtf));
  return ok
    .filter((r) => r.rtf <= fastest * (1 + TIE_MARGIN))
    .sort((a, b) => a.threads - b.threads || a.rtf - b.rtf)[0];
}

/** GPU only when it clearly beats the best CPU run; otherwise the CPU run is chosen. */
function bestWithGpu<T extends WhisperRun>(runs: T[]): T | undefined {
  const cpu = best(runs.filter((r) => !r.useGpu));
  const gpu = best(runs.filter((r) => r.useGpu));
  if (!gpu) return cpu;
  if (!cpu) return gpu;
  return gpu.rtf <= cpu.rtf * (1 - GPU_MARGIN) ? gpu : cpu;
}

export function decideChoice(m: Measurements): CheckChoice {
  if (m.stage1TimedOut) return { slow: true, live: false };
  const choice: CheckChoice = {};

  const final = bestWithGpu(m.final);
  if (final) {
    choice.finalThreads = final.threads;
    choice.finalGpu = final.useGpu;
  }

  const sherpa = best(m.sherpa);
  if (sherpa) choice.sherpaThreads = sherpa.threads;

  // Live: the accurate model is eligible only if its own two-stream run passes; otherwise the
  // baseline model decides. A borderline result (above the limit) turns live off.
  const passing = (model: 'baseline' | 'accurate') =>
    bestWithGpu(
      m.live.filter((r) => r.model === model && usable(r.rtf) && r.rtf <= LIVE_RTF_LIMIT),
    );
  const accurate = passing('accurate');
  const baseline = passing('baseline');
  const live = accurate ?? baseline;
  if (live) {
    choice.live = true;
    choice.liveThreads = live.threads;
    choice.liveGpu = live.useGpu;
    choice.liveModel = accurate ? 'accurate' : 'baseline';
  } else if (m.live.some((r) => usable(r.rtf))) {
    choice.live = false;
  }
  return choice;
}

export function buildResult(
  fingerprint: string,
  m: Measurements,
  now: Date = new Date(),
): CheckResult {
  return {
    version: CHECK_VERSION,
    fingerprint,
    checkedAt: now.toISOString(),
    choice: decideChoice(m),
  };
}

const isInt = (v: unknown, lo: number, hi: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';

/** Keeps only valid fields of a stored choice; anything else is dropped, never trusted. */
export function parseChoice(raw: unknown): CheckChoice {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const c: CheckChoice = {};
  if (isBool(r['live'])) c.live = r['live'];
  if (isInt(r['liveThreads'], 1, 64)) c.liveThreads = r['liveThreads'];
  if (isBool(r['liveGpu'])) c.liveGpu = r['liveGpu'];
  if (r['liveModel'] === 'baseline' || r['liveModel'] === 'accurate') c.liveModel = r['liveModel'];
  if (isInt(r['finalThreads'], 1, 64)) c.finalThreads = r['finalThreads'];
  if (isBool(r['finalGpu'])) c.finalGpu = r['finalGpu'];
  if (isInt(r['sherpaThreads'], 1, 64)) c.sherpaThreads = r['sherpaThreads'];
  if (isBool(r['slow'])) c.slow = r['slow'];
  return c;
}

/** Null for a missing, damaged, other-version or stale (fingerprint mismatch) file. */
export async function readCheckResult(
  file: string,
  fingerprint: string,
): Promise<CheckResult | null> {
  try {
    const raw: unknown = JSON.parse(await readFile(file, 'utf8'));
    if (!raw || typeof raw !== 'object') return null;
    const r = raw as Record<string, unknown>;
    if (r['version'] !== CHECK_VERSION || r['fingerprint'] !== fingerprint) return null;
    if (typeof r['checkedAt'] !== 'string' || Number.isNaN(Date.parse(r['checkedAt']))) return null;
    return {
      version: CHECK_VERSION,
      fingerprint,
      checkedAt: r['checkedAt'],
      choice: parseChoice(r['choice']),
    };
  } catch {
    return null;
  }
}

export async function writeCheckResult(file: string, result: CheckResult): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await writeFile(tmp, JSON.stringify(result, null, 2), 'utf8');
  await rename(tmp, file);
}
