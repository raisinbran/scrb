import type { HiddenWordCounts } from '@scrb/contracts';
import { IconButton } from '../../components/IconButton.tsx';
import { MenuButton } from '../../components/Menu.tsx';
import styles from './recordings.module.css';

interface Props {
  hide: { fillers: boolean; repeats: boolean };
  /** Words the current switches hide. */
  hidden: HiddenWordCounts | undefined;
  /** Words the switches would hide if both were on. */
  hideable: HiddenWordCounts | undefined;
  onChange(next: { fillers: boolean; repeats: boolean }): void;
  /** Very narrow toolbar: one button that opens a menu of the two switches. */
  compact?: boolean;
}

const NONE: HiddenWordCounts = { fillers: 0, repeats: 0 };
const words = (count: number) => `${count} ${count === 1 ? 'word' : 'words'}`;

interface ToggleProps {
  label: string;
  icon: 'hideFillers' | 'hideRepeats';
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
export function HideWordsMenu({
  hide,
  hidden = NONE,
  hideable = NONE,
  onChange,
  compact = false,
}: Props) {
  if (compact) {
    const anyOn = hide.fillers || hide.repeats;
    const count = anyOn
      ? (hide.fillers ? hidden.fillers : 0) + (hide.repeats ? hidden.repeats : 0)
      : hideable.fillers + hideable.repeats;
    return (
      <span className={styles.hideWords}>
        <MenuButton
          label="Hide words"
          tip={count > 0 ? `${words(count)} ${anyOn ? 'hidden' : 'can be hidden'}` : 'Hide words'}
          icon="hideWords"
          menuWidth={300}
          items={[
            {
              label: `Hide filler words (${hideable.fillers}): ${hide.fillers ? 'on' : 'off'}`,
              checked: hide.fillers,
              onSelect: () => onChange({ ...hide, fillers: !hide.fillers }),
            },
            {
              label: `Hide repeated words (${hideable.repeats}): ${hide.repeats ? 'on' : 'off'}`,
              checked: hide.repeats,
              onSelect: () => onChange({ ...hide, repeats: !hide.repeats }),
            },
          ]}
        />
        {count > 0 && (
          <span
            className={anyOn ? styles.hideWordsBadgeOn : styles.hideWordsBadge}
            data-testid="hide-words-count"
            aria-hidden="true"
          >
            {count > 999 ? '999+' : count}
          </span>
        )}
      </span>
    );
  }
  return (
    <>
      <Toggle
        label="Hide filler words"
        icon="hideFillers"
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
