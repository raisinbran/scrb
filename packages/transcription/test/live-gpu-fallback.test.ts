import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { toolsIn, type ModelPaths, type ToolPaths } from '../src/config.js';
import { LiveAudioWorker, type LiveAudioEvent } from '../src/liveAudioWorker.js';
import type { LivePcmFrame } from '../src/livePcmProtocol.js';
import { WorkerProcess, type WorkerSpec } from '../src/worker.js';

// Real processes throughout, except that both whisper servers are one invented script.
const stub = vi.hoisted(() => ({ script: '' }));

vi.mock('../src/worker.js', async (original) => {
  const real = await original<typeof import('../src/worker.js')>();
  class StubbedWorkerProcess extends real.WorkerProcess {
    constructor(spec: WorkerSpec) {
      super(
        spec.name === 'whisper-server'
          ? {
              ...spec,
              command: process.execPath,
              args: [stub.script, spec.command, ...spec.args],
            }
          : spec,
      );
    }
  }
  return {
    ...real,
    WorkerProcess: StubbedWorkerProcess,
    // Only the voice detector runs through this here.
    runToCompletion: async () => 'start = 0, end = 20',
  };
});

/**
 * Every request is written down with the server's own process ID.  A graphics server passes its
 * warm-up, then answers each request with an error and stays up; the processor server does the
 * same only where the test left a `processor-fails` file.
 */
const SERVER = `
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const [tool, ...args] = process.argv.slice(2);
const dir = path.dirname(tool);
const program = path.basename(tool);
const gpu = program.includes('-gpu');
fs.appendFileSync(path.join(dir, 'pids'), process.pid + '\\n');
let requests = 0;
http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    if (req.url === '/health') return res.end('{}');
    requests += 1;
    const body = Buffer.concat(chunks);
    const wav = body.subarray(body.indexOf('RIFF'));
    const audio = wav.subarray(0, 8 + wav.readUInt32LE(4)).toString('base64');
    const failing = gpu ? requests > 1 : fs.existsSync(path.join(dir, 'processor-fails'));
    fs.appendFileSync(path.join(dir, 'requests.jsonl'), JSON.stringify({
      program, pid: process.pid, processorOnly: args.includes('-ng'), failing, audio,
    }) + '\\n');
    res.statusCode = failing ? 500 : 200;
    res.end(JSON.stringify(failing ? { error: 'failed to process audio' } : {
      text: ' Hello',
      segments: [{ words: [{ word: ' Hello', start: 0.01, end: 0.1, probability: 0.9 }] }],
    }));
  });
}).listen(Number(args[args.indexOf('--port') + 1]), '127.0.0.1');
`;

interface Request {
  program: string;
  pid: number;
  processorOnly: boolean;
  failing: boolean;
  audio: string;
}

const models: ModelPaths = {
  speechLive: 'unused',
  speechFinal: 'unused',
  vad: 'unused',
  segmentation: 'unused',
  embedding: 'unused',
};

const frame = (sequence: number): LivePcmFrame => ({
  track: 'mic',
  sequence,
  generation: 0,
  boundary: false,
  startNs: sequence * 100e6,
  samples: new Int16Array(1600).fill(sequence + 1),
});

const running = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe('live text when the graphics server answers with an error but keeps running', () => {
  let compiled: string;
  let root: string;
  let scratch: string;
  let tools: ToolPaths;
  let events: LiveAudioEvent[];
  const workers: LiveAudioWorker[] = [];

  beforeAll(async () => {
    compiled = await mkdtemp(join(tmpdir(), 'scrb-live-gpu-build-'));
    stub.script = join(compiled, 'server.cjs');
    await writeFile(stub.script, SERVER);
    await writeFile(join(compiled, 'package.json'), JSON.stringify({ type: 'module' }));
    const compiler = new WorkerProcess({
      name: 'test-build',
      command: process.execPath,
      args: [
        createRequire(import.meta.url).resolve('typescript/bin/tsc'),
        '--project',
        join(import.meta.dirname, '../tsconfig.build.json'),
        '--outDir',
        compiled,
      ],
    });
    compiler.stdout.resume();
    expect((await compiler.done).code).toBe(0);
  }, 60_000);
  afterAll(() => rm(compiled, { recursive: true, force: true }));

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'scrb-live-gpu-'));
    scratch = await mkdtemp(join(tmpdir(), 'scrb-live-gpu-scratch-'));
    tools = {
      ...toolsIn(root),
      whisperServer: join(root, 'whisper-server.exe'),
    };
    await writeFile(join(root, 'whisper-server-gpu.exe'), '');
    events = [];
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(async () => {
    await Promise.all(workers.splice(0).map((w) => w.close()));
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
    await rm(scratch, { recursive: true, force: true });
  });

  const start = async (): Promise<LiveAudioWorker> => {
    const worker = await LiveAudioWorker.start({
      tools,
      models,
      onEvent: (event) => events.push(event),
      tempRoot: scratch,
      workerArgs: [join(compiled, 'liveWorkerEntry.js')],
      cleanupTimeoutMs: 10_000,
    });
    workers.push(worker);
    return worker;
  };
  /** Half a second of audio is one detection, so exactly one live request. */
  const speak = (worker: LiveAudioWorker, from = 0): void => {
    for (let i = from; i < from + 5; i++) worker.offer(frame(i));
  };
  const requests = async (): Promise<Request[]> =>
    (await readFile(join(root, 'requests.jsonl'), 'utf8').catch(() => ''))
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Request);
  const texts = (): string[] =>
    events.flatMap((e) => (e.type === 'segment' ? [e.segment.text] : []));
  const types = (): string[] => events.map((e) => e.type);

  it('sends the same audio to the processor, loses none of it and leaves the card alone', async () => {
    const worker = await start();
    speak(worker);
    await vi.waitFor(() => expect(texts()).toEqual(['Hello']), 20_000);

    const [warmUp, failed, retried, ...rest] = await requests();
    expect(rest).toEqual([]);
    expect(warmUp).toMatchObject({ program: 'whisper-server-gpu.exe', failing: false });
    expect(failed).toMatchObject({ program: 'whisper-server-gpu.exe', failing: true });
    expect(failed!.pid).toBe(warmUp!.pid);
    expect(retried).toMatchObject({ program: 'whisper-server.exe', processorOnly: true });
    expect(retried!.audio).toBe(failed!.audio);
    expect(running(failed!.pid)).toBe(false);
    expect(types()).not.toContain('skipped');
    expect(types()).not.toContain('restarting');

    // The next audio goes straight to the processor, and so does the next meeting.
    speak(worker, 5);
    await vi.waitFor(() => expect(texts()).toHaveLength(2), 20_000);
    await worker.close();
    speak(await start());
    await vi.waitFor(() => expect(texts()).toHaveLength(3), 20_000);
    const later = (await requests()).slice(3);
    expect(later.map((r) => r.program)).toEqual(['whisper-server.exe', 'whisper-server.exe']);
  }, 60_000);

  it('reports the audio as skipped, once, when the processor fails on it too', async () => {
    await writeFile(join(root, 'processor-fails'), '');
    const worker = await start();
    speak(worker);
    await vi.waitFor(() => expect(types()).toContain('restarting'), 20_000);
    await rm(join(root, 'processor-fails'));

    expect((await requests()).map((r) => [r.program, r.failing])).toEqual([
      ['whisper-server-gpu.exe', false],
      ['whisper-server-gpu.exe', true],
      ['whisper-server.exe', true],
    ]);
    expect(events.filter((e) => e.type === 'skipped')).toEqual([
      { type: 'skipped', gap: { track: 'mic', startMs: 0, endMs: 500, reason: 'worker' } },
    ]);

    speak(worker, 5);
    await vi.waitFor(() => expect(texts()).toEqual(['Hello']), 20_000);
    expect((await requests()).at(-1)!.program).toBe('whisper-server.exe');
  }, 60_000);

  it('leaves no server or scratch behind when closed during the change', async () => {
    const worker = await start();
    speak(worker);
    await vi.waitFor(async () => expect(await requests()).toHaveLength(2), 20_000);
    await worker.close();
    const pids = (await readFile(join(root, 'pids'), 'utf8')).trim().split('\n').map(Number);
    expect(pids.filter(running)).toEqual([]);
    expect(types()).not.toContain('failed');
    expect(await readdir(scratch)).toEqual([]);
  }, 60_000);
});
