import { createContext, useContext, type ReactNode } from 'react';
import type { ScreenId } from '../screens/index.ts';
import { readStored, writeStored } from './stored-value.ts';
import styles from './navigation.module.css';

const GoToContext = createContext<((id: ScreenId) => void) | null>(null);
export const GoToProvider = GoToContext.Provider;

/** Switches to a screen the way the sidebar does. Null where no shell is mounted (isolated tests). */
export function useGoTo(): ((id: ScreenId) => void) | null {
  return useContext(GoToContext);
}

const HELP_CHAPTER_KEY = 'scrb.help-chapter';

/** Opens Help at a numbered chapter of the User Manual. Null where no shell is mounted. */
export function useOpenHelp(): ((chapter: number) => void) | null {
  const goTo = useGoTo();
  if (!goTo) return null;
  return (chapter) => {
    writeStored(HELP_CHAPTER_KEY, chapter);
    goTo('help');
  };
}

/** The chapter Help was asked to open at, once: a later visit starts at the top again. */
export function takeHelpChapter(): number | null {
  const chapter = readStored<number>(HELP_CHAPTER_KEY);
  if (chapter !== null) writeStored(HELP_CHAPTER_KEY, null);
  return chapter;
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
