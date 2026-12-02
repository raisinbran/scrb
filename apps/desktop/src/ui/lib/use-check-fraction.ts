import { useEffect, useState } from 'react';

/** The most the computer check may take; the backend stops it here. */
const CHECK_BUDGET_MS = 90_000;

/**
 * How far along a running computer check probably is, for the standard progress bar. The backend
 * reports no progress, so this is elapsed time over the 90 s budget. It stops at 95%, because the
 * check often ends sooner and the bar must never claim to be done before it is.
 */
export function useCheckFraction(running: boolean): number {
  const [fraction, setFraction] = useState(0);
  useEffect(() => {
    if (!running) return undefined;
    const start = Date.now();
    const timer = setInterval(
      () => setFraction(Math.min(0.95, (Date.now() - start) / CHECK_BUDGET_MS)),
      1000,
    );
    return () => {
      clearInterval(timer);
      setFraction(0);
    };
  }, [running]);
  return fraction;
}
