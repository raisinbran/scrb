// @vitest-environment node
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTimers, parseWhisperTimings, type TimerSetup } from './performance-timers.ts';

describe('parseWhisperTimings', () => {
  it('reads load and total time from whisper.cpp stderr', () => {
    const err =
      'whisper_print_timings:     load time =   812.34 ms\nwhisper_print_timings:    total time =  5012.00 ms\n';
    expect(parseWhisperTimings(err)).toEqual({ loadMs: 812.34, totalMs: 5012 });
  });
  it('is null when the lines are missing', () => {
    expect(parseWhisperTimings('nothing useful')).toBeNull();
  });
});

describe.skipIf(process.platform === 'win32')('whisper timer with a stand-in tool', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'scrb-timers-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const setupWith = (script: string): TimerSetup => {
    const cli = path.join(dir, 'whisper-cli');
    writeFileSync(cli, `#!/bin/sh\n${script}\n`);
    chmodSync(cli, 0o755);
    const f = path.join(dir, 'f');
    writeFileSync(f, 'x');
    return {
      tools: { whisperCli: cli, sherpaSidecar: path.join(dir, 'none') },
      models: { speechFinal: f, speechLive: f, vad: f, segmentation: f, embedding: f },
      clipWav: f,
      clipSeconds: 10,
      workDir: dir,
    };
  };
  const spec = {
    purpose: 'final',
    model: 'baseline',
    useGpu: false,
    threads: 4,
    streams: 1,
    timeoutMs: 10_000,
  } as const;

  it('computes RTF from whisper timings, excluding model load', async () => {
    const { whisper } = createTimers(
      setupWith(
        'echo "whisper_print_timings:     load time =  2000.00 ms" >&2\necho "whisper_print_timings:    total time =  7000.00 ms" >&2',
      ),
    );
    expect(await whisper(spec)).toEqual({ rtf: 0.5 });
  });

  it('reports a non-zero exit as failed and a hang as a timeout', async () => {
    expect(await createTimers(setupWith('exit 3')).whisper(spec)).toEqual({ failed: true });
    expect(await createTimers(setupWith('sleep 5')).whisper({ ...spec, timeoutMs: 100 })).toEqual({
      timeout: true,
    });
  });

  it('passes -ng only for CPU runs and the thread count through', async () => {
    const out = path.join(dir, 'args.txt');
    const { whisper } = createTimers(setupWith(`echo "$@" > ${out}`));
    await whisper({ ...spec, useGpu: false, threads: 6 });
    const { readFileSync } = await import('node:fs');
    expect(readFileSync(out, 'utf8')).toMatch(/-t 6 .*-ng/);
    await whisper({ ...spec, useGpu: true });
    expect(readFileSync(out, 'utf8')).not.toMatch(/-ng|-ac/);
    await whisper({ ...spec, purpose: 'live', audioContext: 768 });
    expect(readFileSync(out, 'utf8')).toMatch(/-ac 768/);
  });

  it('takes the slowest of two simultaneous live streams', async () => {
    const { whisper } = createTimers(
      setupWith(
        'echo "whisper_print_timings:     load time =  0.00 ms" >&2\necho "whisper_print_timings:    total time =  3000.00 ms" >&2',
      ),
    );
    expect(await whisper({ ...spec, purpose: 'live', streams: 2 })).toEqual({ rtf: 0.3 });
  });
});

describe('whisper timer with a tool the system cannot start', () => {
  it('reports it as failed', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'scrb-timers-'));
    try {
      const cli = path.join(dir, 'whisper-cli.exe');
      writeFileSync(cli, 'not a program');
      chmodSync(cli, 0o755);
      const { whisper } = createTimers({
        tools: { whisperCli: cli, sherpaSidecar: cli },
        models: { speechFinal: cli, speechLive: cli, vad: cli, segmentation: cli, embedding: cli },
        clipWav: cli,
        clipSeconds: 10,
        workDir: dir,
      });
      const run = whisper({
        purpose: 'final',
        model: 'baseline',
        useGpu: false,
        threads: 1,
        streams: 1,
        timeoutMs: 10_000,
      });
      expect(await run).toEqual({ failed: true });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
