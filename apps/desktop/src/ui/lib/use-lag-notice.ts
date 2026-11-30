import { useEffect, useState } from 'react';
import type { TranscriptionLag } from '@scrb/contracts';
import { LAG_NOTICE_MS } from './lag.ts';

/** Once shown, the "catching up" notice stays at least this long after the lag dips below the line. */
export const LAG_NOTICE_HOLD_MS = 6_000;

/**
 * Whether to tell the person the transcript is catching up, and by how many seconds. The lag
 * hovers around the threshold while the engine works, so a notice that followed it would blink.
 * It appears at once and goes only after the lag has stayed below the line for the hold time.
 */
export function useLagNotice(
  lag: TranscriptionLag | null,
  active: boolean,
): { visible: boolean; seconds: number } {
  const behind =
    active && lag?.status === 'lagging' && lag.lagMs >= LAG_NOTICE_MS ? lag.lagMs : null;
  const [held, setHeld] = useState<number | null>(null);

  if (behind !== null && behind !== held) setHeld(behind);

  useEffect(() => {
    if (behind !== null || held === null) return undefined;
    const timer = setTimeout(() => {
      setHeld(null);
    }, LAG_NOTICE_HOLD_MS);
    return () => clearTimeout(timer);
  }, [behind, held]);

  const shown = active && (behind ?? held);
  return { visible: shown !== false && shown !== null, seconds: Math.round((shown || 0) / 1000) };
}
