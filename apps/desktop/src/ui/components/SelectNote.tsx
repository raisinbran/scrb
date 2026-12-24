import type { ReactElement, ReactNode } from 'react';
import { IconGlyph } from './IconButton.tsx';
import { Tooltip } from './Tooltip.tsx';
import styles from './SelectNote.module.css';

export interface FieldNote {
  tone: 'warning' | 'info';
  /** Accessible name of the icon, and the tooltip's text unless `tip` is set. */
  text: string;
  /** Tooltip content when it also holds a link. Keep it to two lines. */
  tip?: ReactNode;
}

/**
 * A select with room for one note about the current choice: an icon inside the box, left of the
 * caret, whose tooltip holds the words. A note coming or going moves and resizes nothing.
 */
export function SelectNote({ note, children }: { note: FieldNote | null; children: ReactElement }) {
  return (
    <div className={styles.field} data-note={note?.tone}>
      {children}
      {note && (
        <span className={styles.slot}>
          <Tooltip
            key={note.text}
            label={note.tip ?? note.text}
            {...(note.tip ? { interactive: true } : {})}
          >
            <button
              type="button"
              className={styles.note}
              data-tone={note.tone}
              aria-label={note.text}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" className={styles.icon}>
                <IconGlyph name={note.tone} />
              </svg>
            </button>
          </Tooltip>
        </span>
      )}
    </div>
  );
}
