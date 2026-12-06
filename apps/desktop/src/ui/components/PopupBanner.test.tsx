import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PopupBanner, PopupLayer } from './PopupBanner.tsx';

afterEach(cleanup);

describe('PopupBanner', () => {
  it('uses the given role and dismisses', () => {
    const onDismiss = vi.fn();
    render(
      <PopupLayer>
        <PopupBanner role="alert" onDismiss={onDismiss}>
          <p>Something failed</p>
        </PopupBanner>
      </PopupLayer>,
    );
    expect(screen.getByRole('alert').textContent).toBe('Something failed');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onDismiss).toHaveBeenCalled();
  });

  it('shows no dismiss button when it cannot be dismissed', () => {
    render(
      <PopupLayer>
        <PopupBanner>
          <p>Deleting</p>
        </PopupBanner>
      </PopupLayer>,
    );
    expect(screen.getByRole('status')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('PopupLayer stack width', () => {
  let resizeCallback: () => void = () => undefined;
  beforeEach(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          resizeCallback = cb;
        }
        observe() {}
        disconnect() {}
      },
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('keeps the wider width when the wider notice goes, and still hands out its stack ref', async () => {
    const stackRef = createRef<HTMLDivElement>();
    const two = (
      <PopupLayer stackRef={stackRef}>
        <PopupBanner>wide</PopupBanner>
        <PopupBanner>narrow</PopupBanner>
      </PopupLayer>
    );
    const { rerender } = render(two);
    const stack = stackRef.current as HTMLDivElement;
    expect(stack).toBeTruthy();
    const width = vi.spyOn(stack, 'getBoundingClientRect');
    width.mockReturnValue({ width: 480 } as DOMRect);
    resizeCallback();
    width.mockReturnValue({ width: 280 } as DOMRect);
    rerender(
      <PopupLayer stackRef={stackRef}>
        <PopupBanner>narrow</PopupBanner>
      </PopupLayer>,
    );
    resizeCallback();
    expect(stack.style.minWidth).toBe('min(480px, 75%)');
    rerender(<PopupLayer stackRef={stackRef} />);
    await Promise.resolve();
    expect(stack.style.minWidth).toBe('');
  });
});
