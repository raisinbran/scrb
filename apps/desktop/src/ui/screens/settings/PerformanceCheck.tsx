import { useCallback, useEffect, useRef, useState } from 'react';
import type { PerformanceCheckSummary, TranscriptionQuality } from '@scrb/contracts';
import { Button } from '../../components/Button.tsx';
import { Progress } from '../../components/Progress.tsx';
import { Tooltip } from '../../components/Tooltip.tsx';
import { useBackend } from '../../lib/backend-context.tsx';
import { errorMessage } from '../../lib/use-action.ts';
import styles from '../SettingsScreen.module.css';

export const QUALITY_NAMES: Record<TranscriptionQuality, string> = {
  fast: 'Fast',
  balanced: 'Balanced',
  accurate: 'Best quality',
};

/** The benchmark lives outside the Settings Save and Discard draft: it measures, it does not edit. */
export function usePerformanceCheck() {
  const backend = useBackend();
  const [summary, setSummary] = useState<PerformanceCheckSummary | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stopped, setStopped] = useState(false);
  const stopping = useRef(false);

  useEffect(() => {
    let current = true;
    backend.call('getPerformanceCheck').then(
      (value) => current && setSummary(value),
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [backend]);

  const run = useCallback(async () => {
    setRunning(true);
    setError(null);
    setStopped(false);
    stopping.current = false;
    try {
      setSummary(await backend.call('runPerformanceCheck'));
    } catch (failure) {
      if (stopping.current) setStopped(true);
      else setError(errorMessage(failure));
    } finally {
      setRunning(false);
    }
  }, [backend]);

  const cancel = useCallback(() => {
    stopping.current = true;
    void backend.call('cancelPerformanceCheck').catch(() => undefined);
  }, [backend]);

  return { summary, running, error, stopped, run, cancel };
}

export function describeCheck(summary: PerformanceCheckSummary): string {
  const date = new Date(summary.checkedAt).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  if (summary.outcome === 'slow')
    return `Checked ${date}. This computer is slow, so Fast is recommended and live text is off.`;
  const parts = [
    `${QUALITY_NAMES[summary.recommendedQuality]} recommended`,
    summary.liveText ? 'live text on' : 'live text off',
    ...(summary.gpu ? ['graphics card used'] : []),
  ];
  return `Checked ${date}. ${parts.join(', ')}.`;
}

export function PerformanceCheckRow({ check }: { check: ReturnType<typeof usePerformanceCheck> }) {
  const { summary, running, error, stopped, run, cancel } = check;
  // Every state shows in the one status slot beside the button, so nothing below ever moves.
  return (
    <div className={styles.benchmark}>
      {running ? (
        <Button className={styles.benchmarkButton} onClick={cancel}>
          Cancel
        </Button>
      ) : (
        <Tooltip label="Times this computer and picks the best processing settings for it.">
          <Button className={styles.benchmarkButton} onClick={() => void run()}>
            {summary ? 'Re-run computer benchmark' : 'Run computer benchmark'}
          </Button>
        </Tooltip>
      )}
      <div className={styles.benchmarkStatus}>
        {running ? (
          <div role="status" className={styles.benchmarkBar}>
            <Progress label="Computer benchmark" text="Checking this computer…" />
          </div>
        ) : error ? (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        ) : stopped ? (
          <span role="status" className={styles.help}>
            Stopped. Nothing was changed.
          </span>
        ) : summary ? (
          <span role="status" className={styles.help}>
            {describeCheck(summary)}
          </span>
        ) : null}
      </div>
    </div>
  );
}
