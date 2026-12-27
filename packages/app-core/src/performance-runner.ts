import {
  buildResult,
  writeCheckResult,
  type CheckResult,
  type LiveRun,
  type Measurements,
  type SherpaRun,
  type WhisperRun,
} from './performance-check.ts';
import { QUIET_FINAL_THREADS, QUIET_LIVE_AUDIO_CONTEXT } from './performance.ts';

/**
 * The staged benchmark runner (slice A2b). It decides which runs to try and in what order inside
 * a time budget; the timers that start real tools are injected, so this file never touches a
 * process, a clock or a disk.
 */

export type Outcome = { rtf: number } | { timeout: true } | { failed: true };

export interface WhisperSpec {
  purpose: 'live' | 'final';
  model: 'baseline' | 'accurate';
  useGpu: boolean;
  threads: number;
  /** Live runs time two simultaneous streams, because a meeting has two live tracks. */
  streams: 1 | 2;
  /** Shorter model window, for timing the quiet live setting. */
  audioContext?: number;
  timeoutMs: number;
  signal?: AbortSignal;
}
export interface SherpaSpec {
  threads: number;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface Budgets {
  /** Whole check. */
  totalMs: number;
  /** Stage 1 ends this long after the start, stage 2 and 3 likewise. */
  stage1Ms: number;
  stage2Ms: number;
  stage3Ms: number;
}
export const DEFAULT_BUDGETS: Budgets = {
  totalMs: 90_000,
  stage1Ms: 15_000,
  stage2Ms: 60_000,
  stage3Ms: 90_000,
};

export interface RunnerDeps {
  whisper: (spec: WhisperSpec) => Promise<Outcome>;
  sherpa: (spec: SherpaSpec) => Promise<Outcome>;
  now: () => number;
  cores: number;
  /** Only true when the accurate live model file is installed. */
  accurateAvailable: boolean;
  signal?: AbortSignal;
  budgets?: Budgets;
}

export interface RunnerOutput {
  measurements: Measurements;
  cancelled: boolean;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.trunc(n)));
/** Results this close count as a tie worth running again. */
const CONFIRM_MARGIN = 0.1;

export async function runPerformanceCheck(deps: RunnerDeps): Promise<RunnerOutput> {
  const budgets = deps.budgets ?? DEFAULT_BUDGETS;
  let start = deps.now();
  const m: Measurements = {
    live: [],
    quietLive: [],
    final: [],
    sherpa: [],
    stage1TimedOut: false,
  };
  const cores = Math.max(1, Math.floor(deps.cores));
  let cancelled = false;

  /** Time left for a run in a stage, or 0 when the stage or the whole check is out of budget. */
  const left = (stageMs: number): number =>
    Math.min(start + stageMs, start + budgets.totalMs) - deps.now();
  const stop = (): boolean => {
    if (deps.signal?.aborted) cancelled = true;
    return cancelled;
  };

  const whisper = async (
    stageMs: number,
    spec: Omit<WhisperSpec, 'timeoutMs' | 'signal'>,
  ): Promise<Outcome | 'skipped'> => {
    const timeoutMs = left(stageMs);
    if (stop() || timeoutMs <= 0) return 'skipped';
    const outcome = await deps.whisper({
      ...spec,
      timeoutMs,
      ...(deps.signal ? { signal: deps.signal } : {}),
    });
    stop();
    return outcome;
  };
  const rtfOf = (o: Outcome | 'skipped'): number | null =>
    o !== 'skipped' && 'rtf' in o ? o.rtf : null;

  const probeThreads = Math.min(4, Math.max(1, cores));
  const probeSpec = {
    purpose: 'final',
    model: 'baseline',
    threads: probeThreads,
    streams: 1,
  } as const;

  // The graphics card goes first. Its first run after an install compiles the card's programs
  // (about 25 s on an RTX 3080), so that run is not timed, and neither run spends the CPU's budget.
  const warmUp = rtfOf(await whisper(budgets.stage2Ms, { ...probeSpec, useGpu: true }));
  if (cancelled) return { measurements: m, cancelled };
  start = deps.now();
  // A failed or timed-out GPU probe only means there is no GPU path.
  const gpuProbe =
    warmUp === null ? null : rtfOf(await whisper(budgets.stage1Ms, { ...probeSpec, useGpu: true }));
  if (cancelled) return { measurements: m, cancelled };
  start = deps.now();

  // Stage 1: one quick CPU probe at the default thread count. Not finishing it, with no card to
  // take over, means a slow PC; a failure means a broken tool, so the fixed rule stays.
  const probe = await whisper(budgets.stage1Ms, { ...probeSpec, useGpu: false });
  if (cancelled) return { measurements: m, cancelled };
  const cpuTooSlow = probe !== 'skipped' && 'timeout' in probe;
  if (cpuTooSlow && gpuProbe === null) {
    m.stage1TimedOut = true;
    return { measurements: m, cancelled };
  }
  const probeRtf = rtfOf(probe);
  if (probeRtf === null && !cpuTooSlow) return { measurements: m, cancelled };
  if (probeRtf !== null) m.final.push({ useGpu: false, threads: probeThreads, rtf: probeRtf });
  const gpuWorks = gpuProbe !== null;
  if (gpuProbe !== null) m.final.push({ useGpu: true, threads: probeThreads, rtf: gpuProbe });

  // Stage 2: other CPU thread counts around the probe, then the live model on two streams. The
  // quiet settings go first in each group, because the recommended level uses them.
  // More CPU threads cannot rescue a processor that did not finish the probe.
  const candidates = [
    ...new Set([QUIET_FINAL_THREADS, cores - 2, Math.floor(cores / 2)].map((n) => clamp(n, 2, 8))),
  ]
    .filter((n) => !cpuTooSlow && n !== probeThreads && n <= cores)
    .sort((a, b) => a - b);
  for (const threads of candidates) {
    const rtf = rtfOf(
      await whisper(budgets.stage2Ms, {
        purpose: 'final',
        model: 'baseline',
        useGpu: false,
        threads,
        streams: 1,
      }),
    );
    if (rtf !== null) m.final.push({ useGpu: false, threads, rtf });
  }
  await confirmClosest(m.final, (run) =>
    whisper(budgets.stage2Ms, {
      purpose: 'final',
      model: 'baseline',
      useGpu: run.useGpu,
      threads: run.threads,
      streams: 1,
    }),
  );

  const liveThreads = clamp(Math.floor(cores / 2), 2, 4);
  for (const useGpu of gpuWorks ? [false, true] : [false]) {
    const rtf = rtfOf(
      await whisper(budgets.stage2Ms, {
        purpose: 'live',
        model: 'baseline',
        useGpu,
        threads: 2,
        streams: 2,
        audioContext: QUIET_LIVE_AUDIO_CONTEXT,
      }),
    );
    if (rtf !== null) m.quietLive.push({ useGpu, threads: 2, rtf });
  }
  const liveModels: ('baseline' | 'accurate')[] = deps.accurateAvailable
    ? ['baseline', 'accurate']
    : ['baseline'];
  for (const model of liveModels)
    for (const useGpu of gpuWorks ? [false, true] : [false]) {
      const rtf = rtfOf(
        await whisper(budgets.stage2Ms, {
          purpose: 'live',
          model,
          useGpu,
          threads: liveThreads,
          streams: 2,
        }),
      );
      if (rtf !== null) m.live.push({ model, useGpu, threads: liveThreads, rtf } satisfies LiveRun);
    }

  // Stage 3: the speaker tool at the likely final thread count and one neighbour.
  const bestCpu = [...m.final].filter((r) => !r.useGpu).sort((a, b) => a.rtf - b.rtf)[0];
  const base = bestCpu?.threads ?? probeThreads;
  const sherpaThreads = [...new Set([base, clamp(Math.floor(base / 2), 2, 8)])];
  for (const threads of sherpaThreads) {
    const timeoutMs = left(budgets.stage3Ms);
    if (stop() || timeoutMs <= 0) break;
    const outcome = await deps.sherpa({
      threads,
      timeoutMs,
      ...(deps.signal ? { signal: deps.signal } : {}),
    });
    stop();
    if ('rtf' in outcome) m.sherpa.push({ threads, rtf: outcome.rtf } satisfies SherpaRun);
  }
  return { measurements: m, cancelled };
}

/**
 * When the two fastest final runs are within CONFIRM_MARGIN of each other, runs both again and
 * keeps the slower timing of each, so a lucky run cannot decide the result.
 */
async function confirmClosest(
  runs: WhisperRun[],
  rerun: (run: WhisperRun) => Promise<Outcome | 'skipped'>,
): Promise<void> {
  const ranked = [...runs].sort((a, b) => a.rtf - b.rtf);
  const [first, second] = ranked;
  if (!first || !second || second.rtf > first.rtf * (1 + CONFIRM_MARGIN)) return;
  for (const run of [first, second]) {
    const again = await rerun(run);
    if (again !== 'skipped' && 'rtf' in again) run.rtf = Math.max(run.rtf, again.rtf);
  }
}

/**
 * Runs the check and saves the result. A cancelled run saves nothing, and a failed write counts
 * as no result (null), never a crash: a Windows rename can fail while another process holds the file.
 */
export async function runAndSaveCheck(
  deps: RunnerDeps,
  fingerprint: string,
  file: string,
): Promise<CheckResult | null> {
  const { measurements, cancelled } = await runPerformanceCheck(deps);
  if (cancelled) return null;
  const result = buildResult(fingerprint, measurements);
  try {
    await writeCheckResult(file, result);
  } catch {
    return null;
  }
  return result;
}
