import { useEffect, useRef, useState } from 'react';
import type { PerformanceCheckSummary } from '@scrb/contracts';
import { useBackend } from '../lib/backend-context.tsx';
import { useModelsNeeded } from '../lib/models-missing.tsx';
import { formatPercent } from '../lib/progress-format.ts';
import { readStored, writeStored } from '../lib/stored-value.ts';
import { useCheckFraction } from '../lib/use-check-fraction.ts';
import { useTransientText } from '../lib/transient.ts';
import { describeCheck } from '../screens/settings/PerformanceCheck.tsx';
import { Button } from './Button.tsx';
import { Progress } from './Progress.tsx';
import styles from './FirstRunCheck.module.css';

const BAR_DELAY_MS = 400;

/** Set once the first-run check has run, been stopped or been skipped, so it is offered only once. */
export const FIRST_RUN_CHECK_KEY = 'scrb.first-run-check-done';

/**
 * Times the computer once, the first time Scribe starts with its models installed and no saved
 * result. It runs by itself, shows one compact bar with Skip, and never blocks the app. When the
 * build has nothing to time yet it stays silent and tries again next launch.
 */
export function FirstRunCheck() {
  const backend = useBackend();
  const { setup, missing } = useModelsNeeded();
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<PerformanceCheckSummary | null>(null);
  const started = useRef(false);
  const skipped = useRef(false);
  const ready = setup === 'ready' && !missing;

  useEffect(() => {
    if (!ready || started.current || readStored<boolean>(FIRST_RUN_CHECK_KEY)) return;
    started.current = true;
    void (async () => {
      try {
        if ((await backend.call('getPerformanceCheck')) !== null) {
          writeStored(FIRST_RUN_CHECK_KEY, true);
          return;
        }
        setRunning(true);
        const summary = await backend.call('runPerformanceCheck');
        writeStored(FIRST_RUN_CHECK_KEY, true);
        if (!skipped.current) setResult(summary);
      } catch {
        // Skipped, busy or nothing to time yet: Settings still offers the check.
        if (skipped.current) writeStored(FIRST_RUN_CHECK_KEY, true);
      } finally {
        setRunning(false);
      }
    })();
  }, [backend, ready]);

  const fraction = useCheckFraction(running);
  // A check that cannot run fails at once; the bar waits so it never flashes on those launches.
  const [barShown, setBarShown] = useState(false);
  useEffect(() => {
    if (!running) return undefined;
    const timer = setTimeout(() => setBarShown(true), BAR_DELAY_MS);
    return () => clearTimeout(timer);
  }, [running]);

  const text = useTransientText(result ? describeCheck(result) : null);

  if (running && barShown)
    return (
      <div className={styles.banner} role="status" aria-label="Computer check">
        <div className={styles.bar}>
          <Progress label="Computer check" fraction={fraction} text="Checking this computer…" />
        </div>
        <span className={styles.percent}>{formatPercent(fraction)}</span>
        <Button
          onClick={() => {
            skipped.current = true;
            writeStored(FIRST_RUN_CHECK_KEY, true);
            void backend.call('cancelPerformanceCheck').catch(() => undefined);
          }}
        >
          Skip
        </Button>
      </div>
    );
  if (text)
    return (
      <div className={styles.banner} role="status" aria-label="Computer check">
        {text}
      </div>
    );
  return null;
}
