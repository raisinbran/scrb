import { formatElapsed } from '../../lib/format.ts';
import styles from './recordings.module.css';

export function TimeLink({ ms, onPlay }: { ms: number; onPlay(ms: number): void }) {
  return (
    <button
      type="button"
      className={styles.timeLink}
      aria-label={`Play from ${formatElapsed(ms)}`}
      onClick={() => onPlay(ms)}
    >
      {formatElapsed(ms)}
    </button>
  );
}
