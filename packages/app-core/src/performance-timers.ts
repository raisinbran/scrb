import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import {
  OVERSPLIT_THRESHOLD,
  SherpaWorker,
  gpuBuildOf,
  wholeFileArgs,
  type ModelPaths,
  type ToolPaths,
} from '@scrb/transcription';
import type { Outcome, SherpaSpec, WhisperSpec } from './performance-runner.ts';

/** Everything the real timers need. The clip is a short speech excerpt shipped with the app. */
export interface TimerSetup {
  tools: Pick<ToolPaths, 'whisperCli' | 'sherpaSidecar'>;
  models: Pick<ModelPaths, 'speechFinal' | 'speechLive' | 'vad' | 'segmentation' | 'embedding'> & {
    speechLiveAccurate?: string;
  };
  clipWav: string;
  clipSeconds: number;
  /** Scratch folder for whisper's output files. */
  workDir: string;
}

/**
 * whisper.cpp prints "load time" and "total time" on stderr. Model load is not what the PC's
 * speed means for a long meeting, so it is excluded; wall time is the fallback when the lines
 * are missing.
 */
export function parseWhisperTimings(stderr: string): { loadMs: number; totalMs: number } | null {
  const num = (label: string) =>
    new RegExp(`${label}\\s*=\\s*([0-9]+(?:\\.[0-9]+)?)\\s*ms`).exec(stderr)?.[1];
  const load = num('load time');
  const total = num('total time');
  if (load === undefined || total === undefined) return null;
  return { loadMs: Number(load), totalMs: Number(total) };
}

interface RunResult {
  code: number | null;
  stderr: string;
  wallMs: number;
  timedOut: boolean;
}

function runTool(
  command: string,
  args: string[],
  timeoutMs: number,
  signal: AbortSignal | undefined,
): Promise<RunResult> {
  return new Promise((resolve) => {
    const started = Date.now();
    let child;
    try {
      child = spawn(command, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    } catch {
      // Windows throws at once, without an 'error' event, for a file it cannot start.
      resolve({ code: -1, stderr: '', wallMs: Date.now() - started, timedOut: false });
      return;
    }
    let stderr = '';
    let timedOut = false;
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
    // Below normal priority, so the check never competes with a recording or the UI.
    try {
      if (child.pid) os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
    } catch {
      // Not allowed on this system; the run still happens at normal priority.
    }
    const kill = () => child.kill();
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, timeoutMs);
    signal?.addEventListener('abort', kill, { once: true });
    const finish = (code: number | null) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', kill);
      resolve({ code, stderr, wallMs: Date.now() - started, timedOut });
    };
    child.on('error', () => finish(-1));
    child.on('close', finish);
  });
}

export function createTimers(setup: TimerSetup) {
  const clipMs = setup.clipSeconds * 1000;

  async function whisper(spec: WhisperSpec): Promise<Outcome> {
    const model =
      spec.purpose === 'final'
        ? setup.models.speechFinal
        : spec.model === 'accurate' && setup.models.speechLiveAccurate
          ? setup.models.speechLiveAccurate
          : setup.models.speechLive;
    const runs = await Promise.all(
      Array.from({ length: spec.streams }, (_, i) => {
        const outBase = path.join(setup.workDir, `bench-${process.pid}-${i}`);
        const args =
          spec.purpose === 'final'
            ? [
                ...wholeFileArgs(setup.clipWav, outBase, {
                  model,
                  vadModel: setup.models.vad,
                  threads: spec.threads,
                  useGpu: spec.useGpu,
                }),
                '-np',
              ]
            : [
                '-m',
                model,
                '-f',
                setup.clipWav,
                '-t',
                String(spec.threads),
                '-l',
                'en',
                '-ojf',
                '-of',
                outBase,
                '-np',
                '-nt',
                ...(spec.audioContext ? ['-ac', String(spec.audioContext)] : []),
                ...(spec.useGpu ? [] : ['-ng']),
              ];
        // No fallback here: a failed card run must not be timed as the processor.
        const cli = (spec.useGpu && gpuBuildOf(setup.tools.whisperCli)) || setup.tools.whisperCli;
        return runTool(cli, args, spec.timeoutMs, spec.signal);
      }),
    );
    if (runs.some((r) => r.timedOut)) return { timeout: true };
    if (runs.some((r) => r.code !== 0)) return { failed: true };
    // Simultaneous streams share the PC, so the slowest one is the live headroom.
    const rtfs = runs.map((r) => {
      const t = parseWhisperTimings(r.stderr);
      const ms = t ? Math.max(1, t.totalMs - t.loadMs) : r.wallMs;
      return ms / clipMs;
    });
    return { rtf: Math.max(...rtfs) };
  }

  async function sherpa(spec: SherpaSpec): Promise<Outcome> {
    const controller = new AbortController();
    const abort = () => controller.abort();
    spec.signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, spec.timeoutMs);
    let worker: SherpaWorker | undefined;
    try {
      // Starting the worker loads its models, which is not timed.
      worker = await SherpaWorker.start(
        setup.tools as ToolPaths,
        setup.models as ModelPaths,
        spec.threads,
        controller.signal,
      );
      const started = Date.now();
      await worker.diarizeFile(setup.clipWav, OVERSPLIT_THRESHOLD);
      return { rtf: Math.max(1, Date.now() - started) / clipMs };
    } catch {
      return controller.signal.aborted && !spec.signal?.aborted
        ? { timeout: true }
        : { failed: true };
    } finally {
      clearTimeout(timer);
      spec.signal?.removeEventListener('abort', abort);
      await worker?.close().catch(() => undefined);
    }
  }

  return { whisper, sherpa };
}
