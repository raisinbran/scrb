import type { TranscriptionQuality } from '@scrb/contracts';
import type { CheckChoice } from './performance-check.ts';

export interface Hardware {
  cores: number;
  memoryBytes: number;
}

export interface PerformancePlan {
  /** False means live text is off and the words appear after Stop. */
  live: boolean;
  liveThreads: number;
  finalThreads: number;
  /** Threads for the speaker step; without it that step uses `finalThreads`. */
  sherpaThreads?: number;
  /** Shorter window for the live model, in encoder positions (1500 is the full 30 s). */
  liveAudioContext?: number;
  /** The fields below appear only when a saved benchmark result supplied them. */
  liveGpu?: boolean;
  liveModel?: 'baseline' | 'accurate';
  finalGpu?: boolean;
}

/** Final-pass threads at the quiet levels: about 40% less CPU power than 4 threads on a desktop i7. */
export const QUIET_FINAL_THREADS = 2;
/**
 * Balanced only. Speaker labelling took 6 min on 2 threads and 3.5 min on 4 for a 17.5 min meeting
 * (docs/research/final-pass-speed-20261226.md), at the cost of more heat while it runs.
 */
export const BALANCED_SPEAKER_THREADS = 4;
/**
 * 15 s of audio. Live pieces are at most 4 s, but the model always processes its whole window, so
 * the full 30 s one mostly heats the PC (docs/plans/throttling-20261208.md).
 */
export const QUIET_LIVE_AUDIO_CONTEXT = 768;

const GIB = 1024 ** 3;

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.trunc(n)));

/** Thread counts are whole numbers inside 2 to 8, so the live-config loader's 1 to 64 range holds. */
export function resolvePerformance(
  quality: TranscriptionQuality,
  hw: Hardware,
  check?: CheckChoice | null,
): PerformancePlan {
  const base = resolveFixed(quality, hw);
  return check ? applyCheck(quality, base, check) : base;
}

const whole = (n: number) => clamp(n, 2, 8);

/**
 * Measured values replace the fixed numbers; fields the check lacks keep the fixed rule. The check
 * can only lower live text (off), never raise it: Fast stays off, and turning live on for a PC the
 * fixed rule left off is out of scope for this slice.
 */
function applyCheck(
  quality: TranscriptionQuality,
  base: PerformancePlan,
  c: CheckChoice,
): PerformancePlan {
  const plan: PerformancePlan = { ...base };
  const fast = quality === 'fast';
  if (quality === 'accurate') {
    if (c.finalThreads !== undefined) plan.finalThreads = whole(c.finalThreads);
    if (c.sherpaThreads !== undefined) plan.sherpaThreads = whole(c.sherpaThreads);
  } else if (c.quietFinalThreads !== undefined) {
    plan.finalThreads = whole(c.quietFinalThreads);
    plan.sherpaThreads = Math.max(plan.finalThreads, base.sherpaThreads ?? 0);
  }
  if (c.finalGpu !== undefined && !fast) plan.finalGpu = c.finalGpu;
  if (!fast) {
    if (c.live === false) plan.live = false;
    if (plan.live) {
      const threads =
        quality === 'balanced' ? (c.quietLiveThreads ?? c.liveThreads) : c.liveThreads;
      if (threads !== undefined) plan.liveThreads = whole(threads);
      if (c.liveGpu !== undefined) plan.liveGpu = c.liveGpu;
      // The accurate live model's measured settings (`c.accurate`) are deliberately not applied
      // yet: nothing swaps the live model file, so they would land on the baseline model, a
      // combination that was never timed. The slice that wires the model swap applies them.
    }
  }
  // A PC the check called too slow never keeps live text on.
  if (c.slow) plan.live = false;
  return plan;
}

function resolveFixed(quality: TranscriptionQuality, hw: Hardware): PerformancePlan {
  const cores = Number.isFinite(hw.cores) && hw.cores >= 1 ? Math.floor(hw.cores) : 1;
  switch (quality) {
    case 'fast':
      return { live: false, liveThreads: 2, finalThreads: QUIET_FINAL_THREADS };
    case 'balanced':
      return {
        live: true,
        liveThreads: clamp(Math.floor(cores / 2), 2, 4),
        liveAudioContext: QUIET_LIVE_AUDIO_CONTEXT,
        finalThreads: QUIET_FINAL_THREADS,
        sherpaThreads: clamp(cores, 2, BALANCED_SPEAKER_THREADS),
      };
    case 'accurate':
      return {
        live: true,
        liveThreads: clamp(cores - 2, 2, 8),
        finalThreads: clamp(cores - 2, 2, 8),
      };
  }
}

/** A fixed rule, no timing. Best quality is never the recommendation. */
export function recommendQuality(hw: Hardware): TranscriptionQuality {
  return hw.memoryBytes < 8 * GIB || hw.cores < 4 ? 'fast' : 'balanced';
}
