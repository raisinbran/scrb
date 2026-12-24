/**
 * Runs the computer check again by itself, but only when its saved result no longer fits this
 * computer (new speech tools or models, other hardware) and nobody is using the computer. It never
 * runs on a timer alone and never changes the user's Performance choice.
 */

const POLL_MS = 60_000;
/** While a check runs, how soon a returning user ends it. */
const WATCH_MS = 2_000;
const IDLE_SECONDS = 5 * 60;
/** Runs cut short by a returning user or a recording, per launch. */
const MAX_STOPPED = 3;

export interface RecheckDeps {
  /** True when a result was saved before but no longer matches this computer. */
  stale: () => Promise<boolean>;
  /** Seconds since the last keyboard or mouse input. */
  idleSeconds: () => number;
  onBattery: () => boolean;
  /** Recording, processing or importing. */
  busy: () => boolean;
  run: () => Promise<unknown>;
  cancel: () => void;
  log: (outcome: 'done' | 'stopped' | 'failed') => void;
}

/** Returns a function that stops it for good. */
export function startPerformanceRecheck(deps: RecheckDeps): () => void {
  let finished = false;
  let working = false;
  let stoppedRuns = 0;

  const finish = () => {
    finished = true;
    clearInterval(poll);
  };

  const attempt = async () => {
    if (working || finished) return;
    if (deps.busy() || deps.onBattery() || deps.idleSeconds() < IDLE_SECONDS) return;
    working = true;
    let watch: ReturnType<typeof setInterval> | undefined;
    let interrupted = false;
    try {
      if (!(await deps.stale())) return finish();
      if (finished) return;
      watch = setInterval(() => {
        if (deps.idleSeconds() >= IDLE_SECONDS && !deps.busy()) return;
        interrupted = true;
        deps.cancel();
      }, WATCH_MS);
      await deps.run();
      deps.log('done');
      finish();
    } catch {
      deps.log(interrupted ? 'stopped' : 'failed');
      // A check that cannot run will not run a minute later either; the next launch tries again.
      if (!interrupted || ++stoppedRuns >= MAX_STOPPED) finish();
    } finally {
      clearInterval(watch);
      working = false;
    }
  };

  const poll = setInterval(() => void attempt(), POLL_MS);
  poll.unref();
  return () => {
    if (!finished && working) deps.cancel();
    finish();
  };
}
