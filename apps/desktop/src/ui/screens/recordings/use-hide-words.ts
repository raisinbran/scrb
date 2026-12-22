import { useCallback, useRef, useState } from 'react';
import type { AppSettings } from '@scrb/contracts';
import { useBackend } from '../../lib/backend-context.tsx';

export interface HideChoice {
  fillers: boolean;
  repeats: boolean;
}

const choiceOf = (settings: AppSettings): HideChoice => ({
  fillers: settings.hideFillerWords,
  repeats: settings.hideRepeatedWords,
});

/**
 * The two Hide switches, saved to Settings as they change. A failed save puts back what Settings
 * really holds, and only when no newer choice has been made, so a late failure of an old request
 * never undoes a newer one.
 */
export function useHideWords(initial: HideChoice): [HideChoice, (next: HideChoice) => void] {
  const backend = useBackend();
  const [hide, setHide] = useState(initial);
  const latest = useRef(0);
  const change = useCallback(
    (next: HideChoice) => {
      latest.current += 1;
      const mine = latest.current;
      setHide(next);
      backend
        .call('updateSettings', { hideFillerWords: next.fillers, hideRepeatedWords: next.repeats })
        .catch(() => {
          if (latest.current !== mine) return;
          backend.call('getSettings').then(
            (saved) => {
              if (latest.current === mine) setHide(choiceOf(saved));
            },
            () => undefined,
          );
        });
    },
    [backend],
  );
  return [hide, change];
}
