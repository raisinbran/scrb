/**
 * Tracks whether a library move is copying or switching, so quit, relaunch and shutdown can
 * wait for it instead of closing the index or exiting in the middle of the copy.
 */
export function createStorageMoveGate() {
  let active = false;
  let waiters: Array<() => void> = [];
  return {
    isActive: (): boolean => active,
    setActive(next: boolean): void {
      active = next;
      if (next) return;
      const done = waiters;
      waiters = [];
      for (const resolve of done) resolve();
    },
    /** Resolves when no move is running; resolves at once when none is. */
    whenIdle: (): Promise<void> =>
      active ? new Promise<void>((resolve) => waiters.push(resolve)) : Promise.resolve(),
  };
}

export type StorageMoveGate = ReturnType<typeof createStorageMoveGate>;

/** Quit asks before interrupting work; a running library move counts as that work. */
export function withStorageMove<T extends { recovering: boolean }>(
  activity: T,
  gate: StorageMoveGate,
): T {
  return { ...activity, recovering: activity.recovering || gate.isActive() };
}

/** A restart that would cut a copy short is never idle. */
export function idleWithoutStorageMove(gate: StorageMoveGate, idle: () => boolean): boolean {
  return !gate.isActive() && idle();
}
