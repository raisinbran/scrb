import {
  cloneElement,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactElement,
} from 'react';
import { createPortal } from 'react-dom';
import styles from './Tooltip.module.css';

type Side = 'below' | 'above' | 'right' | 'left';

interface Placed {
  x: number;
  y: number;
  side: Side;
  /** Where the pointer sits along the bubble's edge, so it aims at the middle of the target. */
  arrow: number;
}

/** How long an interactive bubble stays open after the pointer leaves, to cross the gap to it. */
const INTERACTIVE_GRACE_MS = 250;

const CONTROLS = 'button, a[href], input, select, textarea, [role="tab"], [role="menuitem"]';

/**
 * Wraps one control (usually an icon button) and shows its name in a small bubble with a pointer.
 * The bubble goes where it covers no other control: below, above, then beside. `placement` puts
 * one side first, e.g. `right` for a vertical list of icons. The control gets aria-describedby
 * while the bubble is open. Hides on leave, blur, Escape, click. An `interactive` bubble holds a
 * link: it takes the pointer, stays open 250 ms after the pointer leaves so it can be reached, and
 * closes on a click inside it. Its links are pointer-only (the bubble is not in the tab order).
 */
export function Tooltip({
  label,
  placement,
  interactive,
  children,
}: {
  label: ReactNode;
  placement?: Side;
  /** The bubble holds a link: it can be hovered and clicked, and closes a moment after the pointer leaves. */
  interactive?: boolean;
  children: ReactElement<{ 'aria-describedby'?: string }>;
}) {
  const id = useId();
  const [point, setPoint] = useState<Placed | null>(null);
  // The bubble stays mounted at its last place so it can fade out; `open` drives visibility.
  const [open, setOpen] = useState(false);
  const wrapper = useRef<HTMLSpanElement>(null);
  const tip = useRef<HTMLSpanElement>(null);

  const leaveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hide = useCallback(() => setOpen(false), []);
  // The pointer crosses the gap between control and bubble; a short grace keeps the link reachable.
  const leave = useCallback(
    (event?: { relatedTarget: EventTarget | null }) => {
      // Moving from the control onto its own bubble is not leaving.
      const into = event?.relatedTarget;
      if (
        interactive &&
        into instanceof Node &&
        (tip.current?.contains(into) || wrapper.current?.contains(into))
      )
        return;
      clearTimeout(leaveTimer.current);
      if (interactive) leaveTimer.current = setTimeout(hide, INTERACTIVE_GRACE_MS);
      else hide();
    },
    [interactive, hide],
  );
  useEffect(() => () => clearTimeout(leaveTimer.current), []);
  // The bubble is portaled out of the wrapper, so its own pointer events are watched natively:
  // being on the bubble keeps it open, leaving it starts the grace period.
  useEffect(() => {
    const bubble = tip.current;
    if (!interactive || !bubble) return;
    const stay = () => clearTimeout(leaveTimer.current);
    bubble.addEventListener('pointerenter', stay);
    const away = (event: PointerEvent) => leave(event);
    bubble.addEventListener('pointerleave', away);
    return () => {
      bubble.removeEventListener('pointerenter', stay);
      bubble.removeEventListener('pointerleave', away);
    };
  }, [interactive, leave]);
  const show = useCallback(() => {
    clearTimeout(leaveTimer.current);
    const box = wrapper.current?.getBoundingClientRect();
    const tipBox = tip.current?.getBoundingClientRect();
    if (!box || !tipBox || !label) return;

    const edge = 8;
    const gap = 8;
    const width = tipBox.width;
    const height = tipBox.height;
    const centerX = box.left + box.width / 2;
    const centerY = box.top + box.height / 2;
    const clamp = (value: number, margin: number, size: number) =>
      Math.min(Math.max(value, margin), size - margin);
    const clampX = (x: number) => Math.min(Math.max(x, edge), window.innerWidth - width - edge);
    const clampY = (y: number) => Math.min(Math.max(y, edge), window.innerHeight - height - edge);
    const at = (side: Side): Placed => {
      if (side === 'below' || side === 'above') {
        const x = clampX(centerX - width / 2);
        const y = side === 'below' ? box.bottom + gap : box.top - height - gap;
        return { x, y, side, arrow: clamp(centerX - x, Math.min(10, width / 2), width) };
      }
      const y = clampY(centerY - height / 2);
      const x = side === 'right' ? box.right + gap : box.left - width - gap;
      return { x, y, side, arrow: clamp(centerY - y, Math.min(10, height / 2), height) };
    };
    const fits = (p: Placed) =>
      p.x >= edge - 0.5 &&
      p.y >= edge - 0.5 &&
      p.x + width <= window.innerWidth - edge + 0.5 &&
      p.y + height <= window.innerHeight - edge + 0.5;
    const others = [...document.querySelectorAll<HTMLElement>(CONTROLS)].filter(
      (el) =>
        !wrapper.current?.contains(el) &&
        !el.contains(wrapper.current) &&
        !tip.current?.contains(el),
    );
    const covers = (p: Placed) =>
      others.some((el) => {
        const r = el.getBoundingClientRect();
        return (
          r.width > 0 &&
          r.height > 0 &&
          r.left < p.x + width &&
          r.right > p.x &&
          r.top < p.y + height &&
          r.bottom > p.y
        );
      });
    const order: Side[] = ['below', 'above', 'right', 'left'];
    const sides = placement ? [placement, ...order.filter((side) => side !== placement)] : order;
    const options = sides.map(at);
    // When every centred spot covers a control, slide the bubble along the edge (the pointer still
    // aims at the control) to the nearest spot that covers none.
    const slid = () => {
      const margin = Math.min(10, width / 2);
      const lo = Math.max(edge, centerX - (width - margin));
      const hi = Math.min(window.innerWidth - width - edge, centerX - margin);
      const found: Placed[] = [];
      for (const side of sides.filter((s) => s === 'below' || s === 'above')) {
        const base = at(side);
        for (const x of [
          ...Array.from({ length: Math.floor((hi - lo) / 8) + 1 }, (_, i) => lo + i * 8),
          hi,
        ]) {
          found.push({ ...base, x, arrow: clamp(centerX - x, margin, width) });
        }
      }
      return found
        .filter((p) => fits(p) && !covers(p))
        .sort(
          (p, q) => Math.abs(p.x - (centerX - width / 2)) - Math.abs(q.x - (centerX - width / 2)),
        )[0];
    };
    const chosen =
      options.find((p) => fits(p) && !covers(p)) ?? slid() ?? options.find(fits) ?? options[0]!;
    setPoint(chosen);
    setOpen(true);
  }, [label, placement]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') hide();
    };
    const onResize = () => {
      if (open) show();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
    };
  }, [open, hide, show]);

  // Focus that follows a mouse press is not keyboard focus, so it shows no instant tip.
  const pressed = useRef(false);
  const onFocus = () => {
    const keyboard = !pressed.current;
    pressed.current = false;
    if (keyboard) {
      show();
    }
  };

  // Keep the control's existing description (e.g., why Start is disabled) when the tip opens.
  const originalDescription = children.props['aria-describedby'];
  const activeDescription = [originalDescription, id].filter(Boolean).join(' ');

  return (
    <span
      ref={wrapper}
      className={styles.wrapper}
      onPointerEnter={show}
      onPointerLeave={leave}
      onPointerDown={(event) => {
        // A press inside the bubble is a click on its link, which must still land.
        if (tip.current?.contains(event.target as Node)) return;
        pressed.current = true;
        hide();
      }}
      onPointerUp={() => {
        pressed.current = false;
      }}
      onFocus={onFocus}
      onBlur={(event) => {
        if (tip.current?.contains(event.relatedTarget as Node | null)) return;
        hide();
      }}
    >
      {cloneElement(children, open ? { 'aria-describedby': activeDescription } : {})}
      {createPortal(
        <span
          ref={tip}
          id={id}
          role="tooltip"
          className={styles.tip}
          aria-hidden={!open}
          data-open={open || undefined}
          data-interactive={interactive || undefined}
          onClick={interactive ? hide : undefined}
          data-side={point?.side}
          style={
            point
              ? { left: point.x, top: point.y, ['--arrow-pos' as string]: `${point.arrow}px` }
              : undefined
          }
        >
          {label}
          <span className={styles.arrow} aria-hidden="true" />
        </span>,
        document.body,
      )}
    </span>
  );
}
