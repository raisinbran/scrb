import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { Backend } from '@scrb/contracts';
import { BackendProvider } from '../../lib/backend-context.tsx';
import { useHideWords } from './use-hide-words.ts';

interface Deferred {
  patch: { hideFillerWords: boolean; hideRepeatedWords: boolean };
  resolve(): void;
  reject(): void;
}

function setup(saved = { hideFillerWords: false, hideRepeatedWords: false }) {
  const updates: Deferred[] = [];
  const backend = {
    call: (name: string, patch?: Deferred['patch']) => {
      if (name === 'getSettings') return Promise.resolve({ ...saved });
      return new Promise((resolve, reject) => {
        updates.push({
          patch: patch as Deferred['patch'],
          resolve: () => {
            saved = { ...(patch as Deferred['patch']) };
            resolve({});
          },
          reject: () => reject(new Error('refused')),
        });
      });
    },
    on: () => () => undefined,
  } as unknown as Backend;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <BackendProvider backend={backend}>{children}</BackendProvider>
  );
  return { updates, wrapper };
}

describe('useHideWords', () => {
  afterEach(cleanup);

  it('does not undo a newer choice when an older save fails afterwards', async () => {
    const { updates, wrapper } = setup();
    const { result } = renderHook(() => useHideWords({ fillers: false, repeats: false }), {
      wrapper,
    });
    act(() => result.current[1]({ fillers: true, repeats: false }));
    act(() => result.current[1]({ fillers: true, repeats: true }));
    await act(async () => updates[1]?.resolve());
    await act(async () => updates[0]?.reject());
    expect(result.current[0]).toEqual({ fillers: true, repeats: true });
  });

  it('puts back the saved choice when the latest save fails', async () => {
    const { updates, wrapper } = setup();
    const { result } = renderHook(() => useHideWords({ fillers: false, repeats: false }), {
      wrapper,
    });
    act(() => result.current[1]({ fillers: true, repeats: false }));
    await act(async () => updates[0]?.reject());
    expect(result.current[0]).toEqual({ fillers: false, repeats: false });
  });
});
