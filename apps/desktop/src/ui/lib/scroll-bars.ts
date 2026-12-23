/**
 * Marks each scrolling area with data-scroll-bar while its scroll bar should show: while the
 * pointer is over it, or for a moment after a key scrolls it (the look is in theme/tokens.css).
 * CSS alone can't do this, because Chromium doesn't repaint a scroll bar when only :hover changes.
 *
 * Other scrolling shows nothing: the live transcript scrolls itself all the time.
 */
const SCROLL_KEYS = new Set([
  'ArrowUp',
  'ArrowDown',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  ' ',
  'Tab',
]);
/** Long enough for a smooth scroll to finish after its key. */
const KEY_COUNTS_MS = 700;
const KEY_SHOWS_MS = 1000;

let hovered = new Set<Element>();
const keyed = new Map<Element, ReturnType<typeof setTimeout>>();
let lastKeyAt = -Infinity;

function mark(area: Element) {
  area.toggleAttribute('data-scroll-bar', hovered.has(area) || keyed.has(area));
}

function hover(target: EventTarget | null) {
  const before = hovered;
  hovered = new Set();
  for (let el = target instanceof Element ? target : null; el; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight + 1) hovered.add(el);
  }
  for (const area of new Set([...before, ...hovered])) mark(area);
}

export function startScrollBars(): void {
  const listen = <K extends keyof WindowEventMap>(
    type: K,
    handle: (event: WindowEventMap[K]) => void,
  ) => window.addEventListener(type, handle, { capture: true, passive: true });

  // A held button may be dragging the bar, which stays until release even if the pointer strays.
  listen('pointerover', (event) => {
    if (event.buttons === 0) hover(event.target);
  });
  listen('pointerout', (event) => {
    if (event.buttons === 0 && event.relatedTarget === null) hover(null);
  });
  // Releasing a scroll bar can send only the mouse event.
  listen('mouseup', (event) => hover(document.elementFromPoint?.(event.clientX, event.clientY)));

  listen('keydown', (event) => {
    if (SCROLL_KEYS.has(event.key)) lastKeyAt = performance.now();
  });
  listen('scroll', (event) => {
    const area = event.target;
    if (!(area instanceof Element) || performance.now() - lastKeyAt > KEY_COUNTS_MS) return;
    clearTimeout(keyed.get(area));
    keyed.set(
      area,
      setTimeout(() => {
        keyed.delete(area);
        mark(area);
      }, KEY_SHOWS_MS),
    );
    mark(area);
  });
}
