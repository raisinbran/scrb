// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startPerformanceRecheck, type RecheckDeps } from './performance-recheck.ts';

const MINUTE = 60_000;

describe('startPerformanceRecheck', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const make = (over: Partial<RecheckDeps> = {}) => {
    const deps = {
      stale: vi.fn(() => Promise.resolve(true)),
      idleSeconds: vi.fn(() => 600),
      onBattery: vi.fn(() => false),
      busy: vi.fn(() => false),
      run: vi.fn((): Promise<unknown> => Promise.resolve()),
      cancel: vi.fn(),
      log: vi.fn(),
      ...over,
    };
    return { deps, stop: startPerformanceRecheck(deps) };
  };

  it('runs once when the saved result no longer fits and the computer is idle', async () => {
    const { deps } = make();
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(deps.run).toHaveBeenCalledTimes(1);
    expect(deps.log).toHaveBeenCalledWith('done');
  });

  it('never runs while the saved result still fits, and stops asking', async () => {
    const { deps } = make({ stale: vi.fn(() => Promise.resolve(false)) });
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(deps.run).not.toHaveBeenCalled();
    expect(deps.stale).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['in use', { idleSeconds: () => 20 }],
    ['on battery', { onBattery: () => true }],
    ['recording or processing', { busy: () => true }],
  ])('waits while the computer is %s', async (_name, over) => {
    const { deps } = make(over);
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(deps.run).not.toHaveBeenCalled();
  });

  it('ends the run when the user comes back, and gives up after three such runs', async () => {
    let idle = 600;
    let reject: (e: Error) => void = () => undefined;
    const { deps } = make({
      idleSeconds: () => idle,
      run: vi.fn(() => {
        setTimeout(() => (idle = 0), 1_000);
        return new Promise((_, r) => (reject = r));
      }),
      cancel: vi.fn(() => {
        reject(new Error('stopped'));
        idle = 600;
      }),
    });
    await vi.advanceTimersByTimeAsync(20 * MINUTE);
    expect(deps.run).toHaveBeenCalledTimes(3);
    expect(deps.cancel).toHaveBeenCalledTimes(3);
    expect(deps.log).toHaveBeenLastCalledWith('stopped');
  });

  it('does not repeat a check that failed', async () => {
    const { deps } = make({ run: vi.fn(() => Promise.reject(new Error('no tools'))) });
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(deps.run).toHaveBeenCalledTimes(1);
    expect(deps.log).toHaveBeenCalledWith('failed');
  });

  it('closing the app cancels a run in progress and starts no other', async () => {
    const { deps, stop } = make({ run: vi.fn(() => new Promise(() => undefined)) });
    await vi.advanceTimersByTimeAsync(2 * MINUTE);
    stop();
    expect(deps.cancel).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(deps.run).toHaveBeenCalledTimes(1);
  });
});
