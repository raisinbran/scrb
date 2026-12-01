import { useEffect, useState } from 'react';
import { noteOptionalDismiss, useNotificationEnabled } from '../../lib/notification-prefs.ts';
import type { FinalPassStage } from '@scrb/contracts';
export { nextProgress } from '../../lib/final-pass-progress.ts';
import { useFinalPassProgress } from '../../lib/final-pass-progress.ts';
import { PopupBanner } from '../../components/PopupBanner.tsx';
import { estimateRemainingMs, formatEta, formatPercent } from '../../lib/progress-format.ts';
import { Progress } from '../../components/Progress.tsx';
import styles from './recordings.module.css';

const STAGE_LABELS: Record<FinalPassStage, string> = {
  queued: 'Waiting to start...',
  transcribing: 'Transcribing...',
  diarizing: 'Working out who spoke...',
  finishing: 'Finishing up...',
};

/** Re-reads the clock so the time left counts down between progress reports. */
function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

/** Fills from the backend's final-pass progress; until a report arrives the bar is empty. */
export function ProcessingBanner({ meetingId }: { meetingId: string }) {
  const [dismissed, setDismissed] = useState(false);
  const progressNoticesOn = useNotificationEnabled('progress');
  const progress = useFinalPassProgress(meetingId);
  const now = useNow(5_000);
  if (dismissed || !progressNoticesOn) return null;
  const remaining = estimateRemainingMs(progress, now);
  const etaText =
    progress?.stage === 'queued' || !progress
      ? ''
      : remaining === null
        ? 'Estimating time left...'
        : formatEta(remaining);
  return (
    <PopupBanner
      className={styles.processingBanner}
      onDismiss={() => {
        setDismissed(true);
        noteOptionalDismiss();
      }}
    >
      <p role="status">Processing final transcript. Text may change.</p>
      <div className={styles.processingMeta}>
        <span>{STAGE_LABELS[progress?.stage ?? 'queued']}</span>
        <span className={styles.processingPercent}>{formatPercent(progress?.fraction ?? 0)}</span>
        <span className={styles.processingEta}>{etaText}</span>
      </div>
      <Progress label="Final transcript processing" fraction={progress?.fraction ?? 0} />
    </PopupBanner>
  );
}
