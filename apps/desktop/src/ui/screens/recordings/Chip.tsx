import { Tooltip } from '../../components/Tooltip.tsx';
import styles from './recordings.module.css';

/** Short forms for the narrow list; the full text stays in the tooltip and for screen readers. */
const COMPACT_LABELS: Record<string, string> = {
  'Processing final transcript': 'Processing',
  'Recovered after crash': 'Recovered',
  'Transcription failed': 'Failed',
  'Summary generating': 'Generating',
};

/** What each tag means, in 12 words or fewer. Shown on hover and keyboard focus. */
export const CHIP_TIPS: Record<string, string> = {
  Imported: 'User imported this recording.',
  Recorded: 'Scribe recorded this meeting live.',
  Recording: 'Scribe is recording this meeting now.',
  Paused: 'Recording is paused.',
  Importing: 'Scribe is reading and transcribing the imported file.',
  Deleting: 'Scribe is deleting this recording.',
  'Processing final transcript': 'Scribe is improving the transcript after the meeting ended.',
  'Recovered after crash': 'Scribe recovered this recording after an unexpected stop.',
  'Transcription failed': 'The final transcript could not be made. Re-process to retry.',
  'Summary generating': 'Scribe is writing the summary now.',
  'Summary ready': 'A summary has been written for this recording.',
  'Summary edited': 'You edited the summary.',
  'May be outdated': 'The transcript changed after the summary was written.',
};

/** The one status or summary tag, in the list rows and in the meeting header. */
export function Chip({
  text,
  className,
  busy = false,
  full = false,
}: {
  text: string;
  className: string | undefined;
  /** Marks the chip the progress bar sits next to. */
  busy?: boolean;
  /** Wide places show the whole wording instead of the short form. */
  full?: boolean;
}) {
  const short = full ? undefined : COMPACT_LABELS[text];
  const mark = busy ? { 'data-busy-chip': '' } : {};
  const chip = short ? (
    <span className={className} {...mark}>
      <span aria-hidden="true">{short}</span>
      <span className={styles.srOnly}>{text}</span>
    </span>
  ) : (
    <span className={className} {...mark}>
      {text}
    </span>
  );
  const tip = CHIP_TIPS[text];
  return tip ? (
    <Tooltip label={tip} placement="above">
      {chip}
    </Tooltip>
  ) : (
    chip
  );
}
