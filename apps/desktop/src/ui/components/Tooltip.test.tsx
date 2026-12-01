import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Tooltip } from './Tooltip.tsx';

function setup() {
  render(
    <Tooltip label="Delete">
      <button type="button">x</button>
    </Tooltip>,
  );
  return screen.getByRole('button');
}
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
    fireEvent.focus(button);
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

  it('keeps a bottom-left tooltip inside the viewport by placing it above the control', () => {
    const button = setup();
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

    fireEvent.focus(button);

    expect(tip().style.left).toBe('8px');
    expect(tip().style.top).toBe('638px');
    expect(tip().dataset['side']).toBe('above');
    expect(tip().dataset.open).toBe('true');
    expect(button.getAttribute('aria-describedby')).toBe(tip().id);
  });

  describe('placement against other controls', () => {
    const rect = (left: number, top: number, w: number, h: number) =>
      ({
        x: left,
        y: top,
        left,
        top,
        right: left + w,
        bottom: top + h,
        width: w,
        height: h,
        toJSON: () => ({}),
      }) as DOMRect;

    function open(others: DOMRect[], placement?: 'right') {
      render(
        <>
          <Tooltip label="Live" {...(placement ? { placement } : {})}>
            <button type="button">live</button>
          </Tooltip>
          {others.map((_, index) => (
            <button type="button" key={index}>{`other${index}`}</button>
          ))}
        </>,
      );
      const live = screen.getByText('live');
      vi.spyOn(live.parentElement as HTMLElement, 'getBoundingClientRect').mockReturnValue(
        rect(100, 100, 36, 36),
      );
      others.forEach((box, index) =>
        vi.spyOn(screen.getByText(`other${index}`), 'getBoundingClientRect').mockReturnValue(box),
      );
      vi.spyOn(tip(), 'getBoundingClientRect').mockReturnValue(rect(0, 0, 80, 24));
      vi.stubGlobal('innerWidth', 1280);
      vi.stubGlobal('innerHeight', 720);
      fireEvent.focus(live);
    }

    it('is centred below by default and may cover controls in other rows', () => {
      open([rect(100, 140, 36, 36), rect(100, 60, 36, 36)]);
      expect(tip().dataset['side']).toBe('below');
      expect(tip().style.left).toBe('78px');
    });

    it('keeps off a neighbour in the same row by not going beside it', () => {
      // A button right next to the target, in the same row: a bubble to the right would hide it.
      open([rect(140, 100, 36, 36)], 'right');
      expect(tip().dataset['side']).toBe('below');
    });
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

  it('does not count its own link as a control to avoid when placing', () => {
    const { wrapper } = setupInteractive();
    const rect = (left: number, top: number, w: number, h: number) =>
      ({
        x: left,
        y: top,
        left,
        top,
        right: left + w,
        bottom: top + h,
        width: w,
        height: h,
        toJSON: () => ({}),
      }) as DOMRect;
    vi.spyOn(wrapper, 'getBoundingClientRect').mockReturnValue(rect(100, 100, 40, 30));
    vi.spyOn(tip(), 'getBoundingClientRect').mockReturnValue(rect(0, 0, 80, 30));
    // The link inside the bubble always lies where the bubble would go below the control.
    vi.spyOn(screen.getByText('Live'), 'getBoundingClientRect').mockReturnValue(
      rect(100, 138, 40, 14),
    );
    vi.stubGlobal('innerWidth', 1280);
    vi.stubGlobal('innerHeight', 720);
    fireEvent.pointerEnter(wrapper);
    expect(tip().dataset['side']).toBe('below');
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
