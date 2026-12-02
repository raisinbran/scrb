import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackendProvider } from '../lib/backend-context.tsx';
import { MockBackend } from '../mocks/index.ts';
import { FIRST_RUN_CHECK_KEY, FirstRunCheck } from './FirstRunCheck.tsx';

function renderCheck(backend: MockBackend) {
  return render(
    <BackendProvider backend={backend}>
      <FirstRunCheck />
    </BackendProvider>,
  );
}

type Call = (name: string, ...rest: unknown[]) => unknown;

/** Holds the run open until the test settles it, so timing on a slow machine cannot change what is shown. */
function holdRun(backend: MockBackend) {
  const original = backend.call.bind(backend) as Call;
  let settle: { ok(): void; stop(): void } = { ok: () => undefined, stop: () => undefined };
  vi.spyOn(backend, 'call').mockImplementation(((name: string, ...rest: unknown[]) => {
    if (name === 'runPerformanceCheck')
      return new Promise((resolve, reject) => {
        settle = {
          ok: () =>
            resolve({
              checkedAt: '2026-12-01T10:00:00.000Z',
              outcome: 'ready',
              recommendedQuality: 'balanced',
              liveText: true,
              gpu: true,
              finalThreads: 8,
            }),
          stop: () => reject(new Error('stopped')),
        };
      });
    if (name === 'cancelPerformanceCheck') {
      settle.stop();
      return Promise.resolve();
    }
    return original(name, ...rest);
  }) as never);
  return { ok: () => settle.ok() };
}

describe('first-run computer check', () => {
  let backend: MockBackend;
  beforeEach(() => {
    window.localStorage.clear();
    backend = new MockBackend();
  });
  afterEach(() => {
    cleanup();
    backend.dispose();
    vi.restoreAllMocks();
  });

  it('runs by itself once, shows Skip while it runs, then a result that is remembered', async () => {
    const run = holdRun(backend);
    renderCheck(backend);
    expect(await screen.findByRole('progressbar', { name: 'Computer check' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Skip' })).toBeTruthy();
    run.ok();
    expect(await screen.findByText(/Balanced recommended, live text on/)).toBeTruthy();
    expect(window.localStorage.getItem(FIRST_RUN_CHECK_KEY)).toBe('true');
  });

  it('Skip stops the check, remembers it, and does not run again', async () => {
    holdRun(backend);
    const view = renderCheck(backend);
    fireEvent.click(await screen.findByRole('button', { name: 'Skip' }));
    await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull());
    expect(window.localStorage.getItem(FIRST_RUN_CHECK_KEY)).toBe('true');
    view.unmount();
    const spy = vi.spyOn(backend, 'call');
    spy.mockClear();
    renderCheck(backend);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(spy).not.toHaveBeenCalledWith('runPerformanceCheck');
  });

  it('does nothing when a result is already saved', async () => {
    await backend.call('runPerformanceCheck');
    renderCheck(backend);
    await waitFor(() => expect(window.localStorage.getItem(FIRST_RUN_CHECK_KEY)).toBe('true'));
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('stays silent and tries again next launch when there is nothing to time', async () => {
    const original = backend.call.bind(backend);
    vi.spyOn(backend, 'call').mockImplementation(((name: string, ...rest: unknown[]) =>
      name === 'runPerformanceCheck'
        ? Promise.reject(new Error('no clip'))
        : (original as (n: string, ...r: unknown[]) => unknown)(name, ...rest)) as never);
    renderCheck(backend);
    await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(window.localStorage.getItem(FIRST_RUN_CHECK_KEY)).toBeNull();
  });
});
