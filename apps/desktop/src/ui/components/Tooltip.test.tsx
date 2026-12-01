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

  it('moves beside the control when below would cover the next button in the list', () => {
    render(
      <>
        <Tooltip label="Live">
          <button type="button">live</button>
        </Tooltip>
        <button type="button">recordings</button>
      </>,
    );
    const live = screen.getByText('live');
    const next = screen.getByText('recordings');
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
    vi.spyOn(live.parentElement as HTMLElement, 'getBoundingClientRect').mockReturnValue(
      rect(20, 100, 36, 36),
    );
    vi.spyOn(next, 'getBoundingClientRect').mockReturnValue(rect(20, 140, 36, 36));
    // Above the control sits another button too (the sidebar toggle), so only the side is free.
    const above = document.createElement('button');
    document.body.append(above);
    vi.spyOn(above, 'getBoundingClientRect').mockReturnValue(rect(20, 60, 36, 36));
    vi.spyOn(tip(), 'getBoundingClientRect').mockReturnValue(rect(0, 0, 80, 24));
    vi.stubGlobal('innerWidth', 1280);
    vi.stubGlobal('innerHeight', 720);
    fireEvent.focus(live);
    expect(tip().dataset['side']).toBe('right');
    expect(tip().style.left).toBe('64px');
    above.remove();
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

  it('slides along the edge to a spot that covers no control', () => {
    render(
      <>
        <Tooltip interactive label="Hi">
          <button type="button">x</button>
        </Tooltip>
        <button type="button">below</button>
        <button type="button">aboveLeft</button>
        <button type="button">besideLeft</button>
        <button type="button">besideRight</button>
      </>,
    );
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
    const wrapper = screen.getByText('x').parentElement as HTMLElement;
    vi.spyOn(wrapper, 'getBoundingClientRect').mockReturnValue(rect(300, 100, 40, 30));
    vi.spyOn(tip(), 'getBoundingClientRect').mockReturnValue(rect(0, 0, 100, 24));
    // One control fills the strip below; another fills the strip above up to x=290.
    vi.spyOn(screen.getByText('below'), 'getBoundingClientRect').mockReturnValue(
      rect(0, 130, 1200, 40),
    );
    vi.spyOn(screen.getByText('aboveLeft'), 'getBoundingClientRect').mockReturnValue(
      rect(0, 60, 290, 40),
    );
    vi.spyOn(screen.getByText('besideLeft'), 'getBoundingClientRect').mockReturnValue(
      rect(0, 100, 295, 30),
    );
    vi.spyOn(screen.getByText('besideRight'), 'getBoundingClientRect').mockReturnValue(
      rect(345, 100, 800, 30),
    );
    vi.stubGlobal('innerWidth', 1280);
    vi.stubGlobal('innerHeight', 720);
    fireEvent.pointerEnter(wrapper);
    expect(tip().dataset['side']).toBe('above');
    expect(Number.parseFloat(tip().style.left)).toBeGreaterThanOrEqual(290);
  });
});
