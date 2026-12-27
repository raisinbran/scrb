import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToolPaths } from '../src/config.js';
import { LiveWhisper, gpuBuildOf, transcribeWholeFile } from '../src/whisper.js';

// Stand-in processes: each start is recorded, and `exits` says which programs fail.
const runs = vi.hoisted(() => ({
  log: [] as { program: string; args: string[] }[],
  exits: new Map<string, number>(),
  crash: null as null | ((code: number) => void),
}));

vi.mock('../src/worker.js', async (original) => {
  const { EventEmitter } = await import('node:events');
  const { writeFileSync: write } = await import('node:fs');
  const path = await import('node:path');
  class WorkerProcess {
    readonly stdout = Object.assign(new EventEmitter(), { resume: () => undefined });
    readonly done: Promise<object>;
    constructor(spec: { command: string; args: string[] }) {
      const program = path.basename(spec.command);
      runs.log.push({ program, args: spec.args });
      const exit = (code: number) => ({ code, signal: null, killed: false, stderrTail: '' });
      const code = runs.exits.get(program);
      if (program.startsWith('whisper-server') && code === undefined) {
        // A server stays up until a test crashes it.
        this.done = new Promise((resolve) => (runs.crash = (c) => resolve(exit(c))));
        return;
      }
      const out = spec.args.indexOf('-of');
      if (!code && out >= 0) write(`${spec.args[out + 1]}.json`, '{"transcription":[]}');
      this.done = Promise.resolve(exit(code ?? 0));
    }
    kill(): void {
      runs.crash?.(null as unknown as number);
    }
  }
  return { ...(await original<object>()), WorkerProcess };
});

let dir = '';
let tools: ToolPaths;
const file = (name: string): string => join(dir, name);
const programs = (): string[] => runs.log.map((r) => r.program);
const usedProcessorOnly = (i: number): boolean => runs.log[i]!.args.includes('-ng');

function install(...names: string[]): void {
  for (const name of names) writeFileSync(file(name), '');
}

const transcribe = (useGpu?: boolean) =>
  transcribeWholeFile(tools, file('audio.wav'), dir, {
    model: 'm',
    vadModel: 'v',
    language: 'de',
    ...(useGpu === undefined ? {} : { useGpu }),
  });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'scrb-gpu-'));
  tools = {
    whisperCli: file('whisper-cli.exe'),
    whisperServer: file('whisper-server.exe'),
  } as ToolPaths;
  runs.log = [];
  runs.exits.clear();
  runs.crash = null;
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.stubGlobal('fetch', async () => new Response('{}'));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

describe('graphics-card builds of the whisper tools', () => {
  it('finds the build shipped beside a tool, with or without .exe', () => {
    install('whisper-cli-gpu.exe', 'whisper-server-gpu');
    expect(basename(gpuBuildOf(tools.whisperCli)!)).toBe('whisper-cli-gpu.exe');
    expect(basename(gpuBuildOf(file('whisper-server'))!)).toBe('whisper-server-gpu');
    expect(gpuBuildOf(file('ffmpeg.exe'))).toBeUndefined();
  });

  it('runs the plain tool, unchanged, where no graphics build is shipped', async () => {
    await transcribe();
    expect(programs()).toEqual(['whisper-cli.exe']);
    expect(usedProcessorOnly(0)).toBe(false);
  });

  it('uses the graphics build, unless the setting or the computer check says no', async () => {
    install('whisper-cli-gpu.exe');
    await transcribe();
    await transcribe(false);
    expect(programs()).toEqual(['whisper-cli-gpu.exe', 'whisper-cli.exe']);
    expect(usedProcessorOnly(1)).toBe(true);
  });

  it('repeats a failed graphics run on the processor and stops using the card', async () => {
    install('whisper-cli-gpu.exe');
    runs.exits.set('whisper-cli-gpu.exe', 3221225781); // e.g. no Vulkan driver
    await transcribe();
    await transcribe();
    expect(programs()).toEqual(['whisper-cli-gpu.exe', 'whisper-cli.exe', 'whisper-cli.exe']);
    expect(usedProcessorOnly(1)).toBe(true);
    expect(usedProcessorOnly(2)).toBe(true);
  });

  it('does not blame the card when the processor fails too', async () => {
    install('whisper-cli-gpu.exe');
    runs.exits.set('whisper-cli-gpu.exe', 1).set('whisper-cli.exe', 1);
    await expect(transcribe()).rejects.toThrow();
    runs.exits.clear();
    await transcribe();
    expect(programs().at(-1)).toBe('whisper-cli-gpu.exe');
  });

  it('starts live text on the processor when the graphics server cannot start', async () => {
    install('whisper-server-gpu.exe');
    runs.exits.set('whisper-server-gpu.exe', 1);
    vi.stubGlobal('fetch', async () => {
      await new Promise((r) => setTimeout(r, 0));
      if (runs.log.length === 1) throw new Error('not listening');
      return new Response('{}');
    });
    await LiveWhisper.start(tools, { model: 'm' });
    expect(programs()).toEqual(['whisper-server-gpu.exe', 'whisper-server.exe']);
    expect(usedProcessorOnly(1)).toBe(true);
  });

  it('starts on the processor when the card cannot do its first request', async () => {
    install('whisper-server-gpu.exe');
    // The server comes up, but decoding fails, as when graphics memory runs out.
    vi.stubGlobal('fetch', async (url: string) => {
      const failing = url.endsWith('/inference') && runs.log.length === 1;
      return new Response('{}', { status: failing ? 500 : 200 });
    });
    runs.exits.delete('whisper-server-gpu.exe');
    await LiveWhisper.start(tools, { model: 'm' });
    expect(programs()).toEqual(['whisper-server-gpu.exe', 'whisper-server.exe']);
  });

  it('restarts on the processor after the graphics server crashes', async () => {
    install('whisper-server-gpu.exe');
    await LiveWhisper.start(tools, { model: 'm' });
    runs.crash!(3221225477);
    await new Promise((r) => setTimeout(r, 0));
    void LiveWhisper.start(tools, { model: 'm' });
    await vi.waitFor(() => expect(programs()).toHaveLength(2));
    expect(programs()).toEqual(['whisper-server-gpu.exe', 'whisper-server.exe']);
  });
});
