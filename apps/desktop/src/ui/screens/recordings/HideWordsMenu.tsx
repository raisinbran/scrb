import type { HiddenWordCounts } from '@scrb/contracts';
import { MenuButton } from '../../components/Menu.tsx';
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
const plural = (count: number, one: string, many: string) => (count === 1 ? one : many);

/** Always-visible switches for hiding filler and repeated words, with a count of what they affect. */
export function HideWordsMenu({ hide, hidden = NONE, hideable = NONE, onChange }: Props) {
  const hiddenTotal = hidden.fillers + hidden.repeats;
  const hideableTotal = hideable.fillers + hideable.repeats;
  const anyOn = hide.fillers || hide.repeats;
  const count = anyOn ? hiddenTotal : hideableTotal;
  const tip = anyOn
    ? `${hiddenTotal} ${plural(hiddenTotal, 'word', 'words')} hidden in this view`
    : hideableTotal > 0
      ? `${hideableTotal} ${plural(hideableTotal, 'word', 'words')} can be hidden`
      : 'Hide filler words such as um, and repeated words';
  return (
    <span className={styles.hideWords}>
      <MenuButton
        label="Hide words"
        tip={tip}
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
