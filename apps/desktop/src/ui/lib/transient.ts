import { useEffect, useState } from 'react';

/** How long a passing notice stays: banners that fade by themselves and temporary title-bar texts alike. */
export const TRANSIENT_NOTICE_MS = 8_000;

/**
 * The text while it is fresh, then null once `ms` has passed since it last changed. A new text starts
 * the clock again; a text that goes away and comes back does too.
 */
export function useTransientText(
  text: string | null | undefined,
  ms: number = TRANSIENT_NOTICE_MS,
): string | null {
  const value = text ?? null;
  const [expired, setExpired] = useState<string | null>(null);
  // Any different text, not only none, clears the marker, so an earlier text coming back shows afresh.
  if (expired !== null && value !== expired) setExpired(null);
  useEffect(() => {
    if (value === null) return undefined;
    const timer = setTimeout(() => setExpired(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return value === expired ? null : value;
}
