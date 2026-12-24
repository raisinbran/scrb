import type { ReactNode } from 'react';
import { Tooltip, type TooltipSide } from './Tooltip.tsx';
import styles from './Greyed.module.css';

/**
 * Wraps a control that `reason` greys out, and shows the reason on hover and on keyboard focus.
 * A disabled control cannot take focus, so the wrapper does while there is a reason.
 */
export function Greyed({
  reason,
  name,
  placement,
  children,
}: {
  /** Why the control is off. Empty while it works. */
  reason: string;
  /** What a screen reader calls the greyed control. */
  name: string;
  /** The side with room for the reason. Below unless set. */
  placement?: TooltipSide;
  children: ReactNode;
}) {
  return (
    <Tooltip label={reason} {...(placement && { placement })}>
      <span
        className={styles.greyed}
        {...(reason && { role: 'group', 'aria-label': name, tabIndex: 0 })}
      >
        {children}
      </span>
    </Tooltip>
  );
}
