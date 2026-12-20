import type { HiddenWordCounts } from '@scrb/contracts';
import { IconButton } from '../../components/IconButton.tsx';
import styles from './recordings.module.css';

interface Props {
  hide: { fillers: boolean; repeats: boolean };
  /** Words the current switches hide. */
  hidden: HiddenWordCounts | undefined;
  /** Words the switches would hide if both were on. */
  hideable: HiddenWordCounts | undefined;
  onChange(next: { fillers: boolean; repeats: boolean }): void;
}

const NONE: HiddenWordCounts = { fillers: 0, repeats: 0 };
const words = (count: number) => `${count} ${count === 1 ? 'word' : 'words'}`;

interface ToggleProps {
  label: string;
  icon: 'hideWords' | 'hideRepeats';
  on: boolean;
  hidden: number;
  hideable: number;
  onToggle(): void;
}

/** One switch. Pressed is an accent outline and tint, so two pressed buttons never merge. */
function Toggle({ label, icon, on, hidden, hideable, onToggle }: ToggleProps) {
  const count = on ? hidden : hideable;
  const tip = on
    ? `${label}: on, ${words(hidden)} hidden`
    : hideable > 0
      ? `${label}: off, ${words(hideable)} can be hidden`
      : `${label}: off`;
  return (
    <span className={styles.hideWords}>
      <IconButton
        label={label}
        tip={tip}
        icon={icon}
        aria-pressed={on}
        className={styles.hideToggle}
        onClick={onToggle}
      />
      {count > 0 && (
        <span
          className={on ? styles.hideWordsBadgeOn : styles.hideWordsBadge}
          data-testid="hide-words-count"
          aria-hidden="true"
        >
          {count > 999 ? '999+' : count}
        </span>
      )}
    </span>
  );
}

/** Two separate switches, each with its own count, always visible in the transcript toolbar. */
export function HideWordsMenu({ hide, hidden = NONE, hideable = NONE, onChange }: Props) {
  return (
    <>
      <Toggle
        label="Hide filler words"
        icon="hideWords"
        on={hide.fillers}
        hidden={hidden.fillers}
        hideable={hideable.fillers}
        onToggle={() => onChange({ ...hide, fillers: !hide.fillers })}
      />
      <Toggle
        label="Hide repeated words"
        icon="hideRepeats"
        on={hide.repeats}
        hidden={hidden.repeats}
        hideable={hideable.repeats}
        onToggle={() => onChange({ ...hide, repeats: !hide.repeats })}
      />
    </>
  );
}
