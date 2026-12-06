import { useEffect, useRef } from 'react';

/**
 * A banner stack is as wide as its widest banner, so it would narrow the moment the widest one
 * fades while others are still showing. This keeps the stack at the widest size it reached until
 * it is empty, so banners never resize while visible.
 */
export function useStackWidthLock() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    let peak = 0;
    const reset = () => {
      peak = 0;
      el.style.minWidth = '';
    };
    const measure = () => {
      if (el.children.length === 0) return reset();
      const width = el.getBoundingClientRect().width;
      if (width > peak) {
        peak = width;
        el.style.minWidth = `min(${peak}px, 75%)`;
      }
    };
    const resizes = new ResizeObserver(measure);
    resizes.observe(el);
    const changes = new MutationObserver(() => {
      if (el.children.length === 0) reset();
    });
    changes.observe(el, { childList: true });
    return () => {
      resizes.disconnect();
      changes.disconnect();
    };
  }, []);
  return ref;
}
