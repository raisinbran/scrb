/**
 * Decides whether the person is asking for a tooltip. When the window comes back to the front (for
 * example with Alt+Tab), the browser gives focus back to the last control and reports a pointer
 * over whatever lies under it, though nobody pointed at or tabbed to anything. So after the window
 * loses focus, hover counts again only once the pointer really moves, and focus counts only when a
 * navigation key moved it.
 *
 * The state is mirrored on the root element for the mini window's CSS tooltips.
 */
const NAVIGATION_KEYS = new Set([
  'Tab',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
]);
const MODIFIER_KEYS = new Set(['Alt', 'AltGraph', 'Control', 'Meta', 'Shift']);

let hoverPaused = false;
let restingAt: { x: number; y: number } | null = null;
/** A navigation key is down and has not moved focus yet. It counts for one focus move only. */
let keyPending = false;
/** The focused control got its focus from a navigation key. */
let focusedByKey = false;

function publish() {
  document.documentElement.toggleAttribute('data-tip-hover-paused', hoverPaused);
  document.documentElement.toggleAttribute('data-tip-keys', focusedByKey);
}

function onPointer(event: PointerEvent) {
  if (!hoverPaused) return;
  const at = { x: event.screenX, y: event.screenY };
  if (restingAt && (restingAt.x !== at.x || restingAt.y !== at.y)) {
    hoverPaused = false;
    publish();
  }
  restingAt = at;
}

// Capture on window runs before any component's own handler for the same event.
window.addEventListener('pointerover', onPointer, true);
window.addEventListener('pointermove', onPointer, true);
window.addEventListener(
  'pointerdown',
  () => {
    keyPending = false;
    focusedByKey = false;
    publish();
  },
  true,
);
window.addEventListener(
  'keydown',
  (event) => {
    if (MODIFIER_KEYS.has(event.key)) return;
    keyPending = NAVIGATION_KEYS.has(event.key);
    if (!keyPending) focusedByKey = false;
    publish();
  },
  true,
);
// Not capturing: a tooltip reads the pending key in its own focus handler, then this uses it up,
// whether or not the control that took the focus has a tooltip.
window.addEventListener('focusin', () => {
  focusedByKey = keyPending;
  keyPending = false;
  publish();
});
// A key that moved no focus, such as an arrow that scrolled, must not count for a later move.
window.addEventListener(
  'keyup',
  (event) => {
    if (NAVIGATION_KEYS.has(event.key)) keyPending = false;
  },
  true,
);
// Not capturing, so these see the window's own events and never a control's, which don't bubble.
window.addEventListener('blur', () => {
  hoverPaused = true;
  restingAt = null;
  keyPending = false;
  focusedByKey = false;
  publish();
});
window.addEventListener('focus', () => {
  restingAt = null;
});

/** False from the moment the window loses focus until the pointer next moves. */
export const hoverIsIntended = () => !hoverPaused;

/** True only when a navigation key, not a click, a script or the window returning, moved focus. */
export const focusIsIntended = () => keyPending;
