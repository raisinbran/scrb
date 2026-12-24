import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Pure decision logic for the first-run benchmark (slice A1). Nothing here times anything or
 * starts a tool; the runner (A2) feeds measured real-time factors in. RTF = processing time ÷
 * audio time, so lower is faster.
 */

/** 2: adds the quiet settings and times live text with the model it really uses. */
export const CHECK_VERSION = 2;
/** Live text needs headroom: a meeting has two live tracks. Provisional until calibrated. */
export const LIVE_RTF_LIMIT = 0.4;
/**
 * The quiet levels take the fewest threads whose final pass stays under this, instead of the
 * fastest. The short check clip reads high: 0.61 on it was 0.39 on 15 minutes of audio
 * (docs/plans/throttling-20261208.md), so 0.75 here means about half real time on a meeting.
 */
export const QUIET_FINAL_RTF_LIMIT = 0.75;
/**
 * For live text on fewer threads with the short window. 0.121 on the clip gave a 3.2 s typical
 * delay with both tracks talking, over the 3 s target, so the limit sits below it with some margin.
 */
export const QUIET_LIVE_RTF_LIMIT = 0.09;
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
/** The baseline live model timed with the short window the quiet level uses, on two streams. */
export type QuietLiveRun = WhisperRun;
export interface SherpaRun {
  threads: number;
  rtf: number;
}

/** Stages that did not finish are simply empty; the resolver keeps its fixed rule for them. */
export interface Measurements {
  live: LiveRun[];
  quietLive: QuietLiveRun[];
  final: WhisperRun[];
  sherpa: SherpaRun[];
  /** True only when the very first probe did not finish inside its budget; other fields are then ignored. */
  stage1TimedOut: boolean;
}

/** What the check decided. A missing field means "no measurement; use the fixed rule". */
export interface CheckChoice {
  live?: boolean;
  /** Threads and GPU measured for the baseline live model. */
  liveThreads?: number;
  liveGpu?: boolean;
  /** Fewest threads that keep live text up with the short window; unset when none did. */
  quietLiveThreads?: number;
  /** Set only when the accurate live model was timed and passed; its own measured settings. */
  accurate?: { threads: number; gpu: boolean };
  finalThreads?: number;
  /** Fewest threads that finish the final pass in reasonable time, for the quiet levels. */
  quietFinalThreads?: number;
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

/** The run with the fewest threads that stays under the limit. */
function quietest<T extends WhisperRun>(runs: T[], useGpu: boolean, limit: number): T | undefined {
  return runs
    .filter((r) => r.useGpu === useGpu && usable(r.rtf) && r.rtf <= limit)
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
    // On a PC where no setting is under the limit, the fastest one keeps the wait bearable.
    choice.quietFinalThreads = (
      quietest(m.final, final.useGpu, QUIET_FINAL_RTF_LIMIT) ?? final
    ).threads;
  }

  const sherpa = best(m.sherpa);
  if (sherpa) choice.sherpaThreads = sherpa.threads;

  // Live settings belong to the model they were timed with, so each model keeps its own. Live is
  // switched off only when the baseline model was measured and failed; if it was never measured
  // (unfinished stage), `live` stays unset and the fixed rule applies.
  const passing = (model: 'baseline' | 'accurate') =>
    bestWithGpu(
      m.live.filter((r) => r.model === model && usable(r.rtf) && r.rtf <= LIVE_RTF_LIMIT),
    );
  const baseline = passing('baseline');
  const accurate = passing('accurate');
  if (baseline) {
    choice.live = true;
    choice.liveThreads = baseline.threads;
    choice.liveGpu = baseline.useGpu;
    const quiet = quietest(m.quietLive, baseline.useGpu, QUIET_LIVE_RTF_LIMIT);
    if (quiet) choice.quietLiveThreads = quiet.threads;
  } else if (m.live.some((r) => r.model === 'baseline' && usable(r.rtf))) {
    choice.live = false;
  }
  if (accurate) choice.accurate = { threads: accurate.threads, gpu: accurate.useGpu };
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

/** Null when any field is present but invalid: a partly trusted result is worse than none. */
export function parseChoice(raw: unknown): CheckChoice | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const c: CheckChoice = {};
  const field = <T>(key: string, ok: (v: unknown) => v is T, set: (v: T) => void): boolean => {
    if (r[key] === undefined) return true;
    if (!ok(r[key])) return false;
    set(r[key]);
    return true;
  };
  const accurate = (v: unknown): v is { threads: number; gpu: boolean } => {
    const a = v as Record<string, unknown> | null;
    return !!a && typeof a === 'object' && isInt(a['threads'], 1, 64) && isBool(a['gpu']);
  };
  const ok =
    field('live', isBool, (v) => (c.live = v)) &&
    field(
      'liveThreads',
      (v): v is number => isInt(v, 1, 64),
      (v) => (c.liveThreads = v),
    ) &&
    field('liveGpu', isBool, (v) => (c.liveGpu = v)) &&
    field(
      'quietLiveThreads',
      (v): v is number => isInt(v, 1, 64),
      (v) => (c.quietLiveThreads = v),
    ) &&
    field('accurate', accurate, (v) => (c.accurate = { threads: v.threads, gpu: v.gpu })) &&
    field(
      'finalThreads',
      (v): v is number => isInt(v, 1, 64),
      (v) => (c.finalThreads = v),
    ) &&
    field(
      'quietFinalThreads',
      (v): v is number => isInt(v, 1, 64),
      (v) => (c.quietFinalThreads = v),
    ) &&
    field('finalGpu', isBool, (v) => (c.finalGpu = v)) &&
    field(
      'sherpaThreads',
      (v): v is number => isInt(v, 1, 64),
      (v) => (c.sherpaThreads = v),
    ) &&
    field('slow', isBool, (v) => (c.slow = v));
  return ok ? c : null;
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
    const choice = parseChoice(r['choice']);
    if (!choice) return null;
    return { version: CHECK_VERSION, fingerprint, checkedAt: r['checkedAt'], choice };
  } catch {
    return null;
  }
}

export async function writeCheckResult(file: string, result: CheckResult): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  // A unique name, so a first-launch run and a Settings re-run cannot clobber each other.
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(tmp, JSON.stringify(result, null, 2), 'utf8');
  await rename(tmp, file);
}
