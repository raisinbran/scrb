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
  /** The fields below appear only when a saved benchmark result supplied them. */
  liveGpu?: boolean;
  liveModel?: 'baseline' | 'accurate';
  finalGpu?: boolean;
  sherpaThreads?: number;
}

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
  // Fast keeps live off and uses half the measured final threads, so the PC stays usable.
  if (c.finalThreads !== undefined)
    plan.finalThreads = whole(fast ? Math.floor(c.finalThreads / 2) : c.finalThreads);
  if (c.finalGpu !== undefined && !fast) plan.finalGpu = c.finalGpu;
  if (c.sherpaThreads !== undefined) plan.sherpaThreads = whole(c.sherpaThreads);
  if (!fast) {
    if (c.live === false) plan.live = false;
    if (plan.live) {
      if (c.liveThreads !== undefined) plan.liveThreads = whole(c.liveThreads);
      if (c.liveGpu !== undefined) plan.liveGpu = c.liveGpu;
      // The accurate live model is only for Best quality, never a surprise upgrade for Balanced.
      // It takes its own measured threads and GPU flag, never the baseline model's.
      if (quality === 'accurate' && c.accurate) {
        plan.liveModel = 'accurate';
        plan.liveThreads = whole(c.accurate.threads);
        plan.liveGpu = c.accurate.gpu;
      }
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
      return { live: false, liveThreads: 2, finalThreads: clamp(Math.floor(cores / 4), 2, 8) };
    case 'balanced':
      return { live: true, liveThreads: clamp(Math.floor(cores / 2), 2, 4), finalThreads: 4 };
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
