import styles from './Progress.module.css';

interface ProgressProps {
  label: string;
  /** 0 to 1. Leave out when the backend reports no progress; the bar then only shows that work is under way. */
  fraction?: number | undefined;
  /** Short text centred inside a taller bar. It reads on both the empty and the filled part. */
  text?: string | undefined;
  /** What assistive tech hears instead of the drawn text, when that text is only a symbol. */
  spokenText?: string | undefined;
}

export function Progress({ label, fraction, text, spokenText }: ProgressProps) {
  const known = fraction !== undefined && Number.isFinite(fraction);
  const percent = known ? Math.floor(Math.min(1, Math.max(0, fraction)) * 100 + 1e-9) : null;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      {...(percent === null ? {} : { 'aria-valuenow': percent })}
      {...(text
        ? {
            'aria-valuetext':
              spokenText ?? (percent === null || text.includes('%') ? text : `${text} ${percent}%`),
          }
        : {})}
      className={text ? `${styles.track} ${styles.withText}` : styles.track}
    >
      <div
        className={percent === null ? `${styles.fill} ${styles.unknown}` : styles.fill}
        {...(percent === null ? {} : { style: { width: `${percent}%` } })}
      />
      {text && (
        <>
          <span className={styles.text} aria-hidden="true">
            {text}
          </span>
          {percent !== null && (
            <span
              className={`${styles.text} ${styles.textOnFill}`}
              style={{ clipPath: `inset(0 ${100 - percent}% 0 0)` }}
              aria-hidden="true"
            >
              {text}
            </span>
          )}
        </>
      )}
    </div>
  );
}
