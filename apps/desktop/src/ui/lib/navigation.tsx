import { createContext, useContext, type ReactNode } from 'react';
import type { ScreenId } from '../screens/index.ts';
import styles from './navigation.module.css';

const GoToContext = createContext<((id: ScreenId) => void) | null>(null);
export const GoToProvider = GoToContext.Provider;

/** Switches to a screen the way the sidebar does. Null where no shell is mounted (isolated tests). */
export function useGoTo(): ((id: ScreenId) => void) | null {
  return useContext(GoToContext);
}

/**
 * The one way a hint, banner or tooltip sends the person to another screen: the destination word
 * is a link (an anchor, so it is not mistaken for the sidebar's buttons) that switches there. Without a shell it stays plain text, so it never looks clickable
 * and does nothing.
 */
export function ScreenLink({ to, children }: { to: ScreenId; children: ReactNode }) {
  const goTo = useGoTo();
  if (!goTo) return <>{children}</>;
  return (
    <a
      href={`#${to}`}
      className={styles.link}
      onClick={(event) => {
        event.preventDefault();
        goTo(to);
      }}
    >
      {children}
    </a>
  );
}
