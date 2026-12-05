import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import styles from './AnchoredPopup.module.css';

/** Marks the popup root, so hosts can tell a click inside it from an outside click. */
export const ANCHORED_POPUP_MARK = 'data-anchored-popup';

const EDGE = 8;
const ARROW = 8;
const ARROW_INSET = 12;

interface Placement {
  left: number;
  top: number;
  arrowLeft: number;
  side: 'above' | 'below';
}

interface AnchoredPopupProps {
  /** The target's box in viewport coordinates, or null while the target is not on screen. */
  getRect(): { left: number; right: number; top: number; bottom: number } | null;
  /** The target itself when it is one element. A press on it is not an outside click. */
  anchor?: RefObject<Element | null>;
  label: string;
  /** Fixed width in px (default 320). */
  width?: number | string | undefined;
  /** Extra attributes for the popup root (e.g. a host's editor mark). */
  rootProps?: Record<string, string> | undefined;
  /** Called for an outside press, the same as the form's Cancel or X. */
  onDismiss(): void;
  children: ReactNode;
}

/**
 * A banner-style popup that floats over the page, centred on its target with an arrow in the middle
 * of its edge pointing at the target. It sits above the target (below when there is no room), so it
 * never covers it, and it is out of flow, so opening it moves nothing. It follows the target on
 * scroll and resize, and an outside press dismisses it.
 */
export function AnchoredPopup({
  getRect,
  anchor,
  label,
  rootProps,
  width,
  onDismiss,
  children,
}: AnchoredPopupProps) {
  const root = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<Placement | null>(null);
  const dismiss = useRef(onDismiss);
  const rectOf = useRef(getRect);
  useLayoutEffect(() => {
    dismiss.current = onDismiss;
    rectOf.current = getRect;
  });

  const place = useCallback(() => {
    const target = rectOf.current();
    const box = root.current?.getBoundingClientRect();
    if (!target || !box) {
      setPlacement(null);
      return;
    }
    const targetCenter = (target.left + target.right) / 2;
    const left = Math.min(
      Math.max(targetCenter - box.width / 2, EDGE),
      Math.max(window.innerWidth - box.width - EDGE, EDGE),
    );
    const roomAbove = target.top - box.height - ARROW - EDGE;
    const side = roomAbove >= 0 ? 'above' : 'below';
    const top = side === 'above' ? target.top - box.height - ARROW : target.bottom + ARROW;
    // Centred on the target, so the arrow is in the middle; at a window edge it slides to keep pointing.
    const arrowLeft = Math.min(Math.max(targetCenter - left, ARROW_INSET), box.width - ARROW_INSET);
    setPlacement((previous) =>
      previous &&
      previous.left === left &&
      previous.top === top &&
      previous.arrowLeft === arrowLeft &&
      previous.side === side
        ? previous
        : { left, top, arrowLeft, side },
    );
  }, []);

  useLayoutEffect(() => {
    place();
  });

  // The popup grows when an error line appears; an above-placed one must keep clear of its target.
  useEffect(() => {
    const node = root.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => place());
    observer.observe(node);
    return () => observer.disconnect();
  }, [place]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (root.current?.contains(target) || anchor?.current?.contains(target)) return;
      dismiss.current();
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [anchor, place]);

  return createPortal(
    <div
      ref={root}
      {...{ [ANCHORED_POPUP_MARK]: '', ...rootProps }}
      role="group"
      aria-label={label}
      className={styles.popup}
      data-side={placement?.side}
      style={
        placement
          ? {
              left: placement.left,
              top: placement.top,
              width,
              ['--arrow-left' as string]: `${placement.arrowLeft}px`,
            }
          : { visibility: 'hidden', left: 0, top: 0, width }
      }
    >
      {children}
      <span className={styles.arrow} aria-hidden="true" />
    </div>,
    document.body,
  );
}

/**
 * Width for a popup holding one text field and two icon buttons. The field shows at least 18
 * characters and grows with the text up to 35; beyond that it scrolls. The extra pixels cover the
 * field's padding and border, the two 30px buttons, their gaps and the popup's own padding.
 */
export function fieldPopupWidth(length: number): string {
  const characters = Math.min(Math.max(length, 18), 35);
  return `calc(${characters}ch + 120px)`;
}
