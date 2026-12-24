import { useCallback, useEffect, useRef, useState } from 'react';
import type { PerformanceCheckSummary, TranscriptionQuality } from '@scrb/contracts';
import { Button } from '../../components/Button.tsx';
import { Progress } from '../../components/Progress.tsx';
import { Tooltip } from '../../components/Tooltip.tsx';
import { useBackend } from '../../lib/backend-context.tsx';
import { formatPercent } from '../../lib/progress-format.ts';
import { useCheckFraction } from '../../lib/use-check-fraction.ts';
import { errorMessage } from '../../lib/use-action.ts';
import styles from '../SettingsScreen.module.css';

export const QUALITY_NAMES: Record<TranscriptionQuality, string> = {
  fast: 'Light',
  balanced: 'Balanced',
  accurate: 'Full power',
};

/** The benchmark lives outside the Settings Save and Discard draft: it measures, it does not edit. */
export function usePerformanceCheck() {
  const backend = useBackend();
  const [summary, setSummary] = useState<PerformanceCheckSummary | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stopped, setStopped] = useState(false);
  const stopping = useRef(false);
  const inFlight = useRef(false);

  useEffect(() => {
    let current = true;
    backend.call('getPerformanceCheck').then(
      (value) => current && setSummary(value),
      () => undefined,
    );
    return () => {
      current = false;
      // Leaving Settings ends a run in progress, so coming back never meets a hidden one.
      if (inFlight.current) void backend.call('cancelPerformanceCheck').catch(() => undefined);
    };
  }, [backend]);

  const run = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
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
      inFlight.current = false;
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
    return `Checked ${date}. This computer is slow, so Light is recommended and live text is off.`;
  const parts = [
    `${QUALITY_NAMES[summary.recommendedQuality]} recommended`,
    summary.liveText ? 'live text on' : 'live text off',
    ...(summary.gpu ? ['graphics card used'] : []),
  ];
  return `Checked ${date}. ${parts.join(', ')}.`;
}

export function PerformanceCheckRow({ check }: { check: ReturnType<typeof usePerformanceCheck> }) {
  const { summary, running, error, stopped, run, cancel } = check;
  const fraction = useCheckFraction(running);
  // One button element for every state, so keyboard focus stays on it. Every state shows in the
  // one status slot beside it, so nothing below ever moves.
  return (
    <div className={styles.benchmark}>
      <Tooltip
        placement="above"
        label="Times this computer, recommends a Performance level and sets how hard each level works it."
      >
        <Button className={styles.benchmarkButton} onClick={running ? cancel : () => void run()}>
          {running ? 'Cancel' : summary ? 'Re-run computer benchmark' : 'Run computer benchmark'}
        </Button>
      </Tooltip>
      <div className={styles.benchmarkStatus} aria-live="polite">
        {running ? (
          <div className={styles.benchmarkRow}>
            <div className={styles.benchmarkBar}>
              <Progress
                label="Computer benchmark"
                fraction={fraction}
                text="Checking this computer…"
              />
            </div>
            <span className={styles.benchmarkPercent}>{formatPercent(fraction)}</span>
          </div>
        ) : error ? (
          <p role="alert" className={styles.benchmarkMessage}>
            {error}
          </p>
        ) : (
          <span className={styles.help}>
            {stopped ? 'Stopped. Nothing was changed.' : ''}
            {stopped && summary ? ' ' : ''}
            {summary ? describeCheck(summary) : ''}
          </span>
        )}
      </div>
    </div>
  );
}
