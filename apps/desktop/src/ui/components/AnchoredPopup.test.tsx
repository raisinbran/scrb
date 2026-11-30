import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AnchoredPopup, fieldPopupWidth } from './AnchoredPopup.tsx';

const popupBox = { width: 200, height: 80 };

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement,
  ) {
    const rect = this.hasAttribute('data-anchored-popup') ? popupBox : { width: 0, height: 0 };
    return { ...rect, x: 0, y: 0, left: 0, top: 0, right: 0, bottom: 0, toJSON: () => ({}) };
  });
  Object.defineProperty(window, 'innerWidth', { value: 1000, configurable: true });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const target = (left: number, top: number, width = 60, height = 20) => ({
  left,
  right: left + width,
  top,
  bottom: top + height,
});

function open(rect: ReturnType<typeof target>, onDismiss = vi.fn()) {
  render(
    <div>
      <button type="button">outside</button>
      <AnchoredPopup getRect={() => rect} label="Pop" onDismiss={onDismiss}>
        <button type="button">inside</button>
      </AnchoredPopup>
    </div>,
  );
  return { onDismiss, popup: screen.getByRole('group', { name: 'Pop' }) };
}

describe('AnchoredPopup', () => {
  it('stays clear of the target when it grows, e.g. an error line appears', () => {
    let observe: () => void = () => undefined;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          observe = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    const { popup } = open(target(400, 300));
    const before = parseFloat(popup.style.top);
    popupBox.height = 120;
    act(() => observe());
    // The bottom edge, and so the arrow, stays where it was: the popup grew upward.
    expect(parseFloat(popup.style.top) + 120).toBe(before + 80);
    popupBox.height = 80;
    vi.unstubAllGlobals();
  });

  it('sits above the target, centred on it, with the arrow in the middle', () => {
    const { popup } = open(target(400, 300));
    // Target centre is 430; the 200px popup spans 330 to 530, so the arrow is at 100.
    expect(popup.style.left).toBe('330px');
    expect(popup.style.getPropertyValue('--arrow-left')).toBe('100px');
    expect(popup.dataset['side']).toBe('above');
    // Bottom of the popup (top + 80) stops short of the target's top (300).
    expect(parseFloat(popup.style.top) + popupBox.height).toBeLessThan(300);
  });

  it('goes below the target when there is no room above, and still never covers it', () => {
    const { popup } = open(target(400, 20));
    expect(popup.dataset['side']).toBe('below');
    expect(parseFloat(popup.style.top)).toBeGreaterThan(40);
  });

  it('keeps inside the window and slides the arrow to keep pointing at the target', () => {
    const { popup } = open(target(0, 300, 20));
    expect(popup.style.left).toBe('8px');
    expect(parseFloat(popup.style.getPropertyValue('--arrow-left'))).toBeCloseTo(12, 0);
  });

  it('is dismissed by an outside press like Cancel, but not by a press inside', () => {
    const { onDismiss } = open(target(400, 300));
    fireEvent.pointerDown(screen.getByText('inside'));
    expect(onDismiss).not.toHaveBeenCalled();
    fireEvent.pointerDown(screen.getByText('outside'));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('adds nothing to the layout where it is used: it renders in the body, not its host', () => {
    render(
      <div data-testid="host">
        <AnchoredPopup getRect={() => target(400, 300)} label="Pop" onDismiss={() => undefined}>
          x
        </AnchoredPopup>
      </div>,
    );
    expect(screen.getByTestId('host').childElementCount).toBe(0);
    expect(screen.getByRole('group', { name: 'Pop' }).parentElement).toBe(document.body);
  });
});

describe('fieldPopupWidth', () => {
  it('fits 18 characters by default, grows with the text and stops at 35', () => {
    expect(fieldPopupWidth(0)).toBe('calc(18ch + 120px)');
    expect(fieldPopupWidth(18)).toBe('calc(18ch + 120px)');
    expect(fieldPopupWidth(27)).toBe('calc(27ch + 120px)');
    expect(fieldPopupWidth(35)).toBe('calc(35ch + 120px)');
    expect(fieldPopupWidth(200)).toBe('calc(35ch + 120px)');
  });
});
