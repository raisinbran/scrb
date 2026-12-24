import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { startScrollBars } from './scroll-bars.ts';

describe('scroll bar mark', () => {
  let area: HTMLElement;
  let row: HTMLElement;
  let aside: HTMLElement;
  const shown = () => area.hasAttribute('data-scroll-bar');
  const press = (key: string) => window.dispatchEvent(new KeyboardEvent('keydown', { key }));
  const scroll = () => area.dispatchEvent(new Event('scroll'));
  const point = (target: Element, type = 'pointerover', buttons = 0) =>
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, buttons }));

  // One fake clock for all tests, so time never runs backwards between them.
  beforeAll(() => {
    vi.useFakeTimers();
    startScrollBars();
  });
  afterAll(() => {
    vi.useRealTimers();
  });
  beforeEach(() => {
    // Past any key the previous test pressed.
    vi.advanceTimersByTime(5000);
    area = document.body.appendChild(document.createElement('div'));
    row = area.appendChild(document.createElement('div'));
    aside = document.body.appendChild(document.createElement('div'));
    Object.defineProperty(area, 'scrollHeight', { value: 500 });
    Object.defineProperty(area, 'clientHeight', { value: 100 });
  });
  afterEach(() => {
    point(aside, 'pointerout');
    vi.runAllTimers();
    area.remove();
    aside.remove();
  });

  it('shows while the pointer is over the area or anything in it', () => {
    point(row);
    expect(shown()).toBe(true);
    point(aside);
    expect(shown()).toBe(false);
  });

  it('hides when the pointer leaves the window, but not while the bar is dragged', () => {
    point(row);
    point(aside, 'pointerover', 1);
    expect(shown()).toBe(true);
    point(row, 'pointerout');
    expect(shown()).toBe(false);
  });

  it('shows for a moment after a key scrolls the area', () => {
    press('PageDown');
    scroll();
    expect(shown()).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(shown()).toBe(false);
  });

  it('ignores scrolling no key asked for, like the live transcript following itself', () => {
    scroll();
    expect(shown()).toBe(false);
    press('a');
    scroll();
    expect(shown()).toBe(false);
    press('PageDown');
    vi.advanceTimersByTime(800);
    scroll();
    expect(shown()).toBe(false);
  });
});
