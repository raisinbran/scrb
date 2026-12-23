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
import { focusIsIntended, hoverIsIntended } from './tooltip-intent.ts';
import styles from './Tooltip.module.css';

export type TooltipSide = 'below' | 'above' | 'right' | 'left';

interface Placed {
  x: number;
  y: number;
  side: TooltipSide;
  /** Where the pointer sits along the bubble's edge, so it aims at the middle of the target. */
  arrow: number;
}

/** How long an interactive bubble stays open after the pointer leaves, to cross the gap to it. */
const INTERACTIVE_GRACE_MS = 250;

/**
 * Wraps one control (usually an icon button) and shows its name in a small bubble with a pointer.
 * The bubble always opens on its `placement` side (below unless set) and never picks another one,
 * so a control's tooltip is always in the same place; it only slides to stay inside the
 * window. It opens on a real hover or keyboard move, see tooltip-intent.ts. The control gets
 * aria-describedby while the bubble is open. Hides on leave, blur, Escape, click. An `interactive` bubble holds a
 * link: it takes the pointer, stays open 250 ms after the pointer leaves so it can be reached, and
 * closes on a click inside it. Its links are pointer-only (the bubble is not in the tab order).
 */
export function Tooltip({
  label,
  placement = 'below',
  interactive,
  children,
}: {
  label: ReactNode;
  /** The one side the bubble opens on, always. Choose the side that has room wherever the control can be. */
  placement?: TooltipSide;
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
    // A control scrolled hard against the window's edge has less room than the bubble needs. The
    // bubble keeps its side and gives up some of the gap instead.
    const inside = (value: number, size: number, room: number) =>
      Math.max(4, Math.min(value, room - size - 4));
    const at = (side: TooltipSide): Placed => {
      if (side === 'below' || side === 'above') {
        const x = clampX(centerX - width / 2);
        const y = side === 'below' ? box.bottom + gap : box.top - height - gap;
        return {
          x,
          y: inside(y, height, window.innerHeight),
          side,
          arrow: clamp(centerX - x, Math.min(10, width / 2), width),
        };
      }
      const y = clampY(centerY - height / 2);
      const x = side === 'right' ? box.right + gap : box.left - width - gap;
      return {
        x: inside(x, width, window.innerWidth),
        y,
        side,
        arrow: clamp(centerY - y, Math.min(10, height / 2), height),
      };
    };
    setPoint(at(placement));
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

  // A pointer that rests on the control while the window returns opens the bubble once it moves.
  const waiting = useRef(false);
  const hover = () => {
    waiting.current = !hoverIsIntended();
    if (!waiting.current) show();
  };
  useEffect(() => {
    if (!open) return;
    const onWindowBlur = () => {
      waiting.current = wrapper.current?.matches(':hover') ?? false;
      hide();
    };
    window.addEventListener('blur', onWindowBlur);
    return () => window.removeEventListener('blur', onWindowBlur);
  }, [open, hide]);

  // Keep the control's existing description (e.g., why Start is disabled) when the tip opens.
  const originalDescription = children.props['aria-describedby'];
  const activeDescription = [originalDescription, id].filter(Boolean).join(' ');

  return (
    <span
      ref={wrapper}
      className={styles.wrapper}
      onPointerEnter={hover}
      onPointerMove={() => {
        if (waiting.current) hover();
      }}
      onPointerLeave={(event) => {
        waiting.current = false;
        leave(event);
      }}
      onPointerDown={(event) => {
        // A press inside the bubble is a click on its link, which must still land.
        if (tip.current?.contains(event.target as Node)) return;
        waiting.current = false;
        hide();
      }}
      onFocus={() => {
        if (focusIsIntended()) show();
      }}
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
