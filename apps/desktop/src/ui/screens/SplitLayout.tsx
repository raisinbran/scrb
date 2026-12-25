import { useEffect, useRef, useState, type ReactNode } from 'react';
import { HelpLink } from '../components/HelpLink.tsx';
import { useFocusFallback } from './Screen.tsx';
import styles from './SplitLayout.module.css';

/** True while the panel has more to show than fits. */
function useScrolls() {
  const panel = useRef<HTMLDivElement>(null);
  const [scrolls, setScrolls] = useState(false);
  useEffect(() => {
    const element = panel.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const more = element.scrollHeight > element.clientHeight + 1;
      // Dropping the tab stop would throw focus away from a panel that has it, so that waits for
      // the blur below.
      setScrolls(more || document.activeElement === element);
    };
    const sizes = new ResizeObserver(measure);
    const watch = () => {
      sizes.disconnect();
      sizes.observe(element);
      for (const child of element.children) sizes.observe(child);
    };
    const children = new MutationObserver(watch);
    children.observe(element, { childList: true });
    watch();
    element.addEventListener('blur', measure);
    return () => {
      element.removeEventListener('blur', measure);
      sizes.disconnect();
      children.disconnect();
    };
  }, []);
  return { panel, scrolls };
}

/**
 * The one layout for screens with a list: a second column (title, optional pinned header, a
 * scrolling list) and a content panel. Every such screen uses it so width, padding, gutters and
 * scroll behaviour match exactly.
 */
export function SplitLayout({
  title,
  helpChapter,
  titleAction,
  header,
  list,
  contentLabel = `${title} details`,
  children,
}: {
  title: string;
  /** The User Manual chapter the "?" beside the title opens. */
  helpChapter?: number;
  /** Sits at the right end of the title row: a compact button or a search field. */
  titleAction?: ReactNode;
  /** Pinned under the title: search, filters, actions. */
  header?: ReactNode;
  /** Scrolls on its own. */
  list: ReactNode;
  /** Names the content panel for screen readers. */
  contentLabel?: string;
  /** The content panel; it scrolls on its own too. */
  children: ReactNode;
}) {
  const heading = useFocusFallback();
  const { panel, scrolls } = useScrolls();
  return (
    <div className={styles.split} data-split>
      <div className={styles.column}>
        <div className={styles.titleRow}>
          <div className={styles.titleGroup}>
            <h1 ref={heading} className={styles.title} tabIndex={-1}>
              {title}
            </h1>
            {helpChapter !== undefined && <HelpLink screen={title} chapter={helpChapter} />}
          </div>
          {titleAction}
        </div>
        {header && <div className={styles.header}>{header}</div>}
        <div className={styles.listScroll}>{list}</div>
      </div>
      {/* A tab stop only when it scrolls, so the keyboard can reach and scroll it. */}
      <div
        ref={panel}
        className={styles.content}
        data-split-content
        role="region"
        aria-label={contentLabel}
        tabIndex={scrolls ? 0 : undefined}
      >
        {children}
      </div>
    </div>
  );
}
