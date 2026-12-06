import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useStackWidthLock } from './useStackWidthLock.ts';

let resizeCallback: () => void = () => undefined;

function Stack({ count }: { count: number }) {
  const ref = useStackWidthLock();
  return (
    <div ref={ref} data-testid="stack">
      {Array.from({ length: count }, (_, i) => (
        <span key={i}>banner</span>
      ))}
    </div>
  );
}

describe('useStackWidthLock', () => {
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

  it('keeps the widest width while banners remain and releases it when empty', async () => {
    const { getByTestId, rerender } = render(<Stack count={2} />);
    const el = getByTestId('stack');
    const width = vi.spyOn(el, 'getBoundingClientRect');
    width.mockReturnValue({ width: 500 } as DOMRect);
    resizeCallback();
    expect(el.style.minWidth).toBe('min(500px, 75%)');
    width.mockReturnValue({ width: 300 } as DOMRect);
    rerender(<Stack count={1} />);
    resizeCallback();
    expect(el.style.minWidth).toBe('min(500px, 75%)');
    rerender(<Stack count={0} />);
    await Promise.resolve();
    expect(el.style.minWidth).toBe('');
  });
});
