import type { FinalPassProgress } from '@scrb/contracts';

/** "42.3%". Clamped to 0..100; a value that would round up to 100.0 while still short of done reads 99.9 so a bar never says finished early. */
export function formatPercent(fraction: number): string {
  const clamped = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0;
  const tenths = Math.floor(clamped * 1000 + 1e-9) / 10;
  return `${tenths.toFixed(1)}%`;
}

/** The pass must be this far in, and have run this long, before its speed says anything about the rest. */
export const ETA_MIN_FRACTION = 0.03;
export const ETA_MIN_ELAPSED_MS = 30_000;

/**
 * Time left, from the speed measured so far in this pass (fraction done over time since it started).
 * Returns null while there is too little data, or while the pass is waiting to start. The shares the
 * stages take are approximate, so callers show this as "about".
 */
export function estimateRemainingMs(
  progress: Pick<FinalPassProgress, 'stage' | 'fraction' | 'startedAt'> | null,
  nowMs: number,
): number | null {
  if (!progress || progress.stage === 'queued') return null;
  const elapsed = nowMs - Date.parse(progress.startedAt);
  if (!Number.isFinite(elapsed) || elapsed < ETA_MIN_ELAPSED_MS) return null;
  if (!(progress.fraction >= ETA_MIN_FRACTION)) return null;
  const left = Math.max(0, 1 - progress.fraction);
  return (elapsed / progress.fraction) * left;
}

/** "~1 h 12 min left", "~5 min left", "<1 min left". The tilde marks it as an estimate. */
export function formatEta(remainingMs: number): string {
  const minutes = Math.round(remainingMs / 60_000);
  if (remainingMs < 60_000 || minutes < 1) return '<1 min left';
  if (minutes < 60) return `~${minutes} min left`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return `~${hours} h${rest ? ` ${rest} min` : ''} left`;
}
