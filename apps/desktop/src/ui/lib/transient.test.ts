import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TRANSIENT_NOTICE_MS, useTransientText } from './transient.ts';

describe('useTransientText', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('shows a text, then drops it after the shared time', () => {
    const { result } = renderHook(({ text }) => useTransientText(text), {
      initialProps: { text: 'Catching up' as string | null },
    });
    expect(result.current).toBe('Catching up');
    act(() => vi.advanceTimersByTime(TRANSIENT_NOTICE_MS - 1));
    expect(result.current).toBe('Catching up');
    act(() => vi.advanceTimersByTime(2));
    expect(result.current).toBeNull();
  });

  it('starts the clock again for a new text, and for the same text returning', () => {
    const { result, rerender } = renderHook(({ text }) => useTransientText(text), {
      initialProps: { text: 'A' as string | null },
    });
    act(() => vi.advanceTimersByTime(TRANSIENT_NOTICE_MS + 1));
    expect(result.current).toBeNull();
    rerender({ text: 'B' });
    expect(result.current).toBe('B');
    rerender({ text: null });
    rerender({ text: 'A' });
    expect(result.current).toBe('A');
    act(() => vi.advanceTimersByTime(TRANSIENT_NOTICE_MS + 1));
    expect(result.current).toBeNull();
  });

  it('shows an earlier text again when it returns straight after another text', () => {
    const { result, rerender } = renderHook(({ text }) => useTransientText(text), {
      initialProps: { text: 'A' as string | null },
    });
    act(() => vi.advanceTimersByTime(TRANSIENT_NOTICE_MS + 1));
    expect(result.current).toBeNull();
    rerender({ text: 'B' });
    rerender({ text: 'A' });
    expect(result.current).toBe('A');
  });
});
