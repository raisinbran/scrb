import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SplitLayout } from './SplitLayout.tsx';

describe('SplitLayout content panel', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('is a tab stop only while it scrolls, and keeps focus it has until it is left', () => {
    let resized = () => undefined as void;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    render(
      <SplitLayout title="Help" contentLabel="Help chapters" list={null}>
        <p>text</p>
      </SplitLayout>,
    );
    const panel = screen.getByRole('region', { name: 'Help chapters' });
    let height = 500;
    Object.defineProperty(panel, 'scrollHeight', { get: () => height });
    Object.defineProperty(panel, 'clientHeight', { value: 100 });

    act(() => resized());
    expect(panel.getAttribute('tabindex')).toBe('0');
    act(() => panel.focus());
    height = 100;
    act(() => resized());
    expect(document.activeElement).toBe(panel);
    expect(panel.getAttribute('tabindex')).toBe('0');
    act(() => panel.blur());
    expect(panel.getAttribute('tabindex')).toBeNull();
  });
});
