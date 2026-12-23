import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Tooltip, type TooltipSide } from './Tooltip.tsx';

function setup() {
  render(
    <Tooltip label="Delete">
      <button type="button">x</button>
    </Tooltip>,
  );
  return screen.getByRole('button');
}
/** Moves focus the way the Tab key does: the key first, then the focus event. */
const tabTo = (element: HTMLElement) => {
  fireEvent.keyDown(window, { key: 'Tab' });
  fireEvent.focus(element);
};
const tip = () => document.querySelector('[role="tooltip"]') as HTMLElement;

describe('Tooltip', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('shows immediately on pointer enter without a timer', () => {
    const button = setup();
    fireEvent.pointerEnter(button.parentElement as HTMLElement);
    expect(tip().dataset.open).toBe('true');
    expect(button.getAttribute('aria-describedby')).toBe(tip().id);
  });

  it('shows at once on keyboard focus and hides on Escape', () => {
    const button = setup();
    tabTo(button);
    expect(tip().dataset.open).toBe('true');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(tip().dataset.open).toBeUndefined();
    expect(button.getAttribute('aria-describedby')).toBeNull();
  });

  it('preserves an existing accessible description while hovered', () => {
    render(
      <>
        <span id="start-blocked-reason">Download speech models first</span>
        <Tooltip label="Download speech models first">
          <button type="button" aria-describedby="start-blocked-reason">
            Start
          </button>
        </Tooltip>
      </>,
    );
    const button = screen.getByRole('button', { name: 'Start' });
    fireEvent.pointerEnter(button.parentElement as HTMLElement);
    expect(button.getAttribute('aria-describedby')).toBe(`start-blocked-reason ${tip().id}`);
    fireEvent.pointerLeave(button.parentElement as HTMLElement);
    expect(button.getAttribute('aria-describedby')).toBe('start-blocked-reason');
  });

  it('hides immediately on leave and stays hidden until another entry', () => {
    const button = setup();
    const wrapper = button.parentElement as HTMLElement;
    fireEvent.pointerEnter(wrapper);
    expect(tip().dataset.open).toBe('true');
    fireEvent.pointerLeave(wrapper);
    expect(tip().dataset.open).toBeUndefined();
    expect(button.getAttribute('aria-describedby')).toBeNull();
    fireEvent.pointerEnter(wrapper);
    expect(tip().dataset.open).toBe('true');
  });

  it('slides a bottom-left tooltip into the viewport without changing its side', () => {
    render(
      <Tooltip label="Delete" placement="above">
        <button type="button">x</button>
      </Tooltip>,
    );
    const button = screen.getByRole('button');
    const wrapper = button.parentElement as HTMLElement;
    vi.spyOn(wrapper, 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 676,
      left: 0,
      top: 676,
      right: 36,
      bottom: 712,
      width: 36,
      height: 36,
      toJSON: () => ({}),
    } as DOMRect);
    vi.spyOn(tip(), 'getBoundingClientRect').mockReturnValue({
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      right: 100,
      bottom: 30,
      width: 100,
      height: 30,
      toJSON: () => ({}),
    } as DOMRect);
    vi.stubGlobal('innerWidth', 1280);
    vi.stubGlobal('innerHeight', 720);

    tabTo(button);

    expect(tip().style.left).toBe('8px');
    expect(tip().style.top).toBe('638px');
    expect(tip().dataset['side']).toBe('above');
    expect(tip().dataset.open).toBe('true');
    expect(button.getAttribute('aria-describedby')).toBe(tip().id);
  });

  describe('fixed placement', () => {
    const rect = (left: number, top: number, width: number, height: number) =>
      ({ left, top, right: left + width, bottom: top + height, width, height }) as DOMRect;

    function openAt(box: DOMRect, placement?: TooltipSide) {
      render(
        <>
          <Tooltip label="Live" {...(placement ? { placement } : {})}>
            <button type="button">live</button>
          </Tooltip>
          <button type="button">neighbour</button>
        </>,
      );
      const live = screen.getByText('live');
      vi.spyOn(live.parentElement as HTMLElement, 'getBoundingClientRect').mockReturnValue(box);
      vi.spyOn(screen.getByText('neighbour'), 'getBoundingClientRect').mockReturnValue(
        rect(box.right + 4, box.top, 36, 36),
      );
      vi.spyOn(tip(), 'getBoundingClientRect').mockReturnValue(rect(0, 0, 80, 24));
      vi.stubGlobal('innerWidth', 1280);
      vi.stubGlobal('innerHeight', 720);
      tabTo(live);
    }

    it('is centred below by default', () => {
      openAt(rect(100, 100, 36, 36));
      expect(tip().dataset['side']).toBe('below');
      expect(tip().style.left).toBe('78px');
    });

    it.each(['below', 'above', 'right', 'left'] as const)(
      'stays %s in every corner of the window and beside other controls',
      (side) => {
        for (const [left, top] of [
          [0, 0],
          [1244, 0],
          [0, 684],
          [1244, 684],
          [600, 300],
        ] as const) {
          openAt(rect(left, top, 36, 36), side);
          expect(tip().dataset['side']).toBe(side);
          expect(parseFloat(tip().style.left)).toBeGreaterThanOrEqual(4);
          expect(parseFloat(tip().style.left)).toBeLessThanOrEqual(1280 - 80 - 4);
          expect(parseFloat(tip().style.top)).toBeGreaterThanOrEqual(4);
          expect(parseFloat(tip().style.top)).toBeLessThanOrEqual(720 - 24 - 4);
          cleanup();
        }
      },
    );
  });

  describe('when the window comes back to the front', () => {
    const at = (x: number) => ({ screenX: x, screenY: 10 });
    const returnToWindow = () => {
      fireEvent(window, new Event('blur'));
      fireEvent(window, new Event('focus'));
    };
    // Leave the shared pointer state as a new window has it: no pause.
    afterEach(() => {
      fireEvent.pointerMove(document.body, at(901));
      fireEvent.pointerMove(document.body, at(902));
    });

    it('does not open for focus the browser hands back, but does for the next Tab', () => {
      const button = setup();
      tabTo(button);
      expect(tip().dataset.open).toBe('true');
      returnToWindow();
      fireEvent.focus(button);
      expect(tip().dataset.open).toBeUndefined();
      tabTo(button);
      expect(tip().dataset.open).toBe('true');
    });

    it('does not open for a pointer that merely rests there, only once it moves', () => {
      const button = setup();
      returnToWindow();
      fireEvent.pointerEnter(button, at(50));
      fireEvent.pointerMove(button, at(50));
      expect(tip().dataset.open).toBeUndefined();
      fireEvent.pointerMove(button, at(51));
      expect(tip().dataset.open).toBe('true');
    });

    it('closes an open tooltip when the window loses focus', () => {
      const button = setup();
      fireEvent.pointerEnter(button.parentElement as HTMLElement);
      expect(tip().dataset.open).toBe('true');
      fireEvent(window, new Event('blur'));
      expect(tip().dataset.open).toBeUndefined();
    });
  });

  it('does not open for focus that a script moves, such as a dialog closing after a click', () => {
    const button = setup();
    fireEvent.keyDown(window, { key: 'Tab' });
    fireEvent.pointerDown(document.body);
    fireEvent.focus(button);
    expect(tip().dataset.open).toBeUndefined();
  });

  it('counts a navigation key for one focus move only, wherever that focus went', () => {
    render(
      <>
        <button type="button">plain</button>
        <Tooltip label="Delete">
          <button type="button">x</button>
        </Tooltip>
      </>,
    );
    const button = screen.getByText('x');
    tabTo(button);
    expect(tip().dataset.open).toBe('true');
    fireEvent.blur(button);
    fireEvent.focus(button);
    expect(tip().dataset.open).toBeUndefined();

    tabTo(screen.getByText('plain'));
    fireEvent.focus(button);
    expect(tip().dataset.open).toBeUndefined();
  });

  it('forgets a navigation key that moved no focus once it is released', () => {
    const button = setup();
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    fireEvent.keyUp(window, { key: 'ArrowDown' });
    fireEvent.focus(button);
    expect(tip().dataset.open).toBeUndefined();
  });

  it('does not open a closed tooltip when the window resizes', () => {
    const button = setup();
    fireEvent(window, new Event('resize'));
    expect(tip().dataset.open).toBeUndefined();
    expect(button.getAttribute('aria-describedby')).toBeNull();
  });
});

describe('interactive Tooltip', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  function setupInteractive() {
    const onGo = vi.fn();
    render(
      <Tooltip interactive label={<button onClick={onGo}>Live</button>}>
        <button type="button">x</button>
      </Tooltip>,
    );
    const wrapper = screen.getByText('x').parentElement as HTMLElement;
    return { wrapper, onGo };
  }

  it('stays open briefly after the pointer leaves so the link can be reached', () => {
    vi.useFakeTimers();
    const { wrapper } = setupInteractive();
    fireEvent.pointerEnter(wrapper);
    fireEvent.pointerLeave(wrapper);
    expect(tip().dataset.open).toBe('true');
    fireEvent.pointerEnter(wrapper);
    act(() => vi.advanceTimersByTime(1000));
    expect(tip().dataset.open).toBe('true');
    fireEvent.pointerLeave(wrapper);
    act(() => vi.advanceTimersByTime(1000));
    expect(tip().dataset.open).toBeUndefined();
  });

  it('lets a press on the link through and closes after the click', () => {
    const { wrapper, onGo } = setupInteractive();
    fireEvent.pointerEnter(wrapper);
    const link = screen.getByText('Live');
    fireEvent.pointerDown(link);
    expect(tip().dataset.open).toBe('true');
    fireEvent.click(link);
    expect(onGo).toHaveBeenCalledOnce();
    expect(tip().dataset.open).toBeUndefined();
  });

  it('stays open when the pointer moves from the bubble back onto the control', () => {
    vi.useFakeTimers();
    const { wrapper } = setupInteractive();
    fireEvent.pointerEnter(wrapper);
    fireEvent.pointerLeave(tip(), { relatedTarget: screen.getByText('x') });
    act(() => vi.advanceTimersByTime(1000));
    expect(tip().dataset.open).toBe('true');
  });

  it('closes a grace period after the pointer leaves the bubble itself', () => {
    vi.useFakeTimers();
    const { wrapper } = setupInteractive();
    fireEvent.pointerEnter(wrapper);
    fireEvent.pointerEnter(tip());
    fireEvent.pointerLeave(tip());
    expect(tip().dataset.open).toBe('true');
    act(() => vi.advanceTimersByTime(1000));
    expect(tip().dataset.open).toBeUndefined();
  });
});
