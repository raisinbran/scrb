import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { decideChoice } from './performance-check.ts';
import {
  runAndSaveCheck,
  runPerformanceCheck,
  type Outcome,
  type RunnerDeps,
  type SherpaSpec,
  type WhisperSpec,
} from './performance-runner.ts';

/** A fake PC: every run costs `costMs` of fake time and gets its RTF from `rtf`. */
function fake(
  rtf: (s: WhisperSpec) => Outcome,
  opts: {
    cores?: number;
    costMs?: number;
    accurate?: boolean;
    signal?: AbortSignal;
    sherpa?: (s: SherpaSpec) => Outcome;
  } = {},
) {
  let t = 0;
  const calls: WhisperSpec[] = [];
  const sherpaCalls: SherpaSpec[] = [];
  const deps: RunnerDeps = {
    whisper: (s) => {
      calls.push(s);
      t += opts.costMs ?? 1000;
      return Promise.resolve(rtf(s));
    },
    sherpa: (s) => {
      sherpaCalls.push(s);
      t += opts.costMs ?? 1000;
      return Promise.resolve(opts.sherpa?.(s) ?? { rtf: 0.2 });
    },
    now: () => t,
    cores: opts.cores ?? 20,
    accurateAvailable: opts.accurate ?? false,
    ...(opts.signal ? { signal: opts.signal } : {}),
  };
  return { deps, calls, sherpaCalls };
}

describe('runPerformanceCheck', () => {
  it('measures CPU threads, GPU, live on two streams and the speaker tool on a fast PC', async () => {
    const { deps, calls, sherpaCalls } = fake((s) => ({
      rtf: (s.useGpu ? 0.1 : 0.6) / Math.sqrt(s.threads),
    }));
    const { measurements: m, cancelled } = await runPerformanceCheck(deps);
    expect(cancelled).toBe(false);
    expect(m.stage1TimedOut).toBe(false);
    expect(m.final.some((r) => r.useGpu)).toBe(true);
    expect(new Set(m.final.filter((r) => !r.useGpu).map((r) => r.threads))).toEqual(
      new Set([2, 4, 8]),
    );
    expect(calls.filter((c) => c.purpose === 'live').every((c) => c.streams === 2)).toBe(true);
    expect(m.live.length).toBe(2);
    const quiet = calls.filter((c) => c.audioContext !== undefined);
    expect(quiet.map((c) => [c.purpose, c.threads, c.audioContext])).toEqual([
      ['live', 2, 768],
      ['live', 2, 768],
    ]);
    expect(m.quietLive.length).toBe(2);
    expect(sherpaCalls.length).toBe(2);
    expect(decideChoice(m)).toMatchObject({ live: true, finalGpu: true });
  });

  it('a stage-1 timeout means slow and runs nothing else', async () => {
    const { deps, calls } = fake(() => ({ timeout: true }));
    const { measurements } = await runPerformanceCheck(deps);
    expect(measurements.stage1TimedOut).toBe(true);
    // The graphics warm-up, which also timed out, and the CPU probe.
    expect(calls.map((c) => c.useGpu)).toEqual([true, false]);
    expect(decideChoice(measurements)).toEqual({ slow: true, live: false });
  });

  it('a failed probe is a broken tool, not a slow PC: no measurements, fixed rule stays', async () => {
    const { deps } = fake(() => ({ failed: true }));
    const { measurements } = await runPerformanceCheck(deps);
    expect(measurements).toEqual({
      live: [],
      quietLive: [],
      final: [],
      sherpa: [],
      stage1TimedOut: false,
    });
  });

  it('still uses a working GPU when the CPU cannot finish its probe', async () => {
    const { deps, calls } = fake((s) => (s.useGpu ? { rtf: 0.05 } : { timeout: true }));
    const { measurements: m } = await runPerformanceCheck(deps);
    expect(m.stage1TimedOut).toBe(false);
    expect(decideChoice(m)).toMatchObject({ finalGpu: true, live: true, liveGpu: true });
    // No further CPU thread counts are tried for the final pass.
    expect(calls.filter((c) => c.purpose === 'final' && !c.useGpu)).toHaveLength(1);
  });

  it('times the GPU on its second run, after the first has compiled the card programs', async () => {
    let gpuRuns = 0;
    const { deps } = fake((s) => ({ rtf: s.useGpu ? (++gpuRuns === 1 ? 0.7 : 0.05) : 0.4 }));
    const { measurements: m } = await runPerformanceCheck(deps);
    expect(m.final.find((r) => r.useGpu)?.rtf).toBe(0.05);
  });

  it('a failing GPU run only means no GPU path', async () => {
    const { deps } = fake((s) => (s.useGpu ? { failed: true } : { rtf: 0.5 }));
    const { measurements: m } = await runPerformanceCheck(deps);
    expect(m.final.some((r) => r.useGpu)).toBe(false);
    expect(m.live.some((r) => r.useGpu)).toBe(false);
    expect(m.live.length).toBe(1);
  });

  it('times the accurate live model only when it is installed', async () => {
    const without = await runPerformanceCheck(fake(() => ({ rtf: 0.3 }), { accurate: false }).deps);
    expect(without.measurements.live.some((r) => r.model === 'accurate')).toBe(false);
    const withIt = await runPerformanceCheck(fake(() => ({ rtf: 0.3 }), { accurate: true }).deps);
    expect(withIt.measurements.live.some((r) => r.model === 'accurate')).toBe(true);
  });

  it('stays inside its budgets on a slow PC and still returns what finished', async () => {
    const { deps } = fake(() => ({ rtf: 2 }), { costMs: 30_000 });
    const { measurements } = await runPerformanceCheck(deps);
    expect(measurements.final.length).toBeGreaterThan(0);
    // Each run was handed no more than the time left: the two GPU runs have their own budgets
    // (60 s and 15 s), and everything after them shares 90 s.
    let t = 0;
    const timeouts: number[] = [];
    const slow: RunnerDeps = {
      ...deps,
      now: () => t,
      whisper: (s) => {
        timeouts.push(s.timeoutMs);
        t += s.timeoutMs;
        return Promise.resolve({ rtf: 2 });
      },
    };
    await runPerformanceCheck(slow);
    expect(t).toBeLessThanOrEqual(165_000);
    expect(timeouts.every((x) => x > 0)).toBe(true);
  });

  it('runs a close pair again and keeps the slower timing of each', async () => {
    let calls = 0;
    const { deps } = fake((s) => {
      if (s.useGpu || s.purpose === 'live') return { failed: true };
      calls += 1;
      // 4 and 8 threads tie at first; the re-runs are slower.
      return { rtf: calls <= 3 ? (s.threads === 8 ? 0.5 : 0.52) : 0.9 };
    });
    const { measurements } = await runPerformanceCheck(deps);
    expect(calls).toBeGreaterThan(3);
    expect(measurements.final.some((r) => r.rtf === 0.9)).toBe(true);
  });

  it('cancels between runs and reports it', async () => {
    const controller = new AbortController();
    const { deps, calls } = fake(
      () => {
        controller.abort();
        return { rtf: 0.5 };
      },
      { signal: controller.signal },
    );
    const out = await runPerformanceCheck(deps);
    expect(out.cancelled).toBe(true);
    expect(calls.length).toBe(1);
  });

  it('never tries more threads than the PC has', async () => {
    const f = fake(() => ({ rtf: 0.4 }), { cores: 2 });
    await runPerformanceCheck(f.deps);
    expect(f.calls.every((c) => c.threads <= 4)).toBe(true);
    expect(f.calls[0]?.threads).toBe(2);
  });
});

describe('runAndSaveCheck', () => {
  it('saves a result, saves nothing when cancelled, and treats a failed write as no result', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'scrb-runner-'));
    const file = path.join(dir, 'c.json');
    const result = await runAndSaveCheck(fake(() => ({ rtf: 0.3 })).deps, 'fp', file);
    expect(result?.fingerprint).toBe('fp');
    expect(JSON.parse(await readFile(file, 'utf8')).fingerprint).toBe('fp');

    const controller = new AbortController();
    controller.abort();
    expect(
      await runAndSaveCheck(
        fake(() => ({ rtf: 0.3 }), { signal: controller.signal }).deps,
        'fp',
        path.join(dir, 'x.json'),
      ),
    ).toBeNull();
    await expect(readFile(path.join(dir, 'x.json'))).rejects.toThrow();

    // A directory where the file should be makes the rename fail.
    expect(await runAndSaveCheck(fake(() => ({ rtf: 0.3 })).deps, 'fp', dir)).toBeNull();
  });
});
