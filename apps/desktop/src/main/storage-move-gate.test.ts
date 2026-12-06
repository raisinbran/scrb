import { describe, expect, it, vi } from 'vitest';
import { relaunchWhenIdle } from './models-ready.ts';
import {
  createStorageMoveGate,
  idleWithoutStorageMove,
  withStorageMove,
} from './storage-move-gate.ts';

describe('storage move gate', () => {
  it('resolves at once when idle', async () => {
    await expect(createStorageMoveGate().whenIdle()).resolves.toBeUndefined();
  });

  it('holds shutdown until the move settles', async () => {
    const gate = createStorageMoveGate();
    gate.setActive(true);
    expect(gate.isActive()).toBe(true);
    let done = false;
    const waiting = gate.whenIdle().then(() => {
      done = true;
    });
    await Promise.resolve();
    expect(done).toBe(false);
    gate.setActive(false);
    await waiting;
    expect(done).toBe(true);
    expect(gate.isActive()).toBe(false);
  });

  it('counts a running move as busy quit work and blocks the model-download relaunch', () => {
    const gate = createStorageMoveGate();
    const base = { recording: false, finalPass: false, importing: false, recovering: false };
    const app = { relaunch: vi.fn(), quit: vi.fn() };
    gate.setActive(true);
    expect(withStorageMove(base, gate).recovering).toBe(true);
    expect(relaunchWhenIdle(app, () => idleWithoutStorageMove(gate, () => true))).toBe(false);
    expect(app.quit).not.toHaveBeenCalled();
    gate.setActive(false);
    expect(withStorageMove(base, gate).recovering).toBe(false);
    expect(relaunchWhenIdle(app, () => idleWithoutStorageMove(gate, () => true))).toBe(true);
  });
});
