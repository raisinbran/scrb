import { createHash } from 'node:crypto';
import {
  existsSync,
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Library } from '@scrb/storage';
import type { FinalTranscript } from '@scrb/transcription';
import {
  createFinalPassRunner,
  FinalPassQueue,
  MISSING_TOOLS_MESSAGE,
  NOT_ENABLED_MESSAGE,
  removeScratchDir,
  resumeFinalPasses,
  sweepFinalPassScratch,
  sealedTracks,
  toModelReplacement,
  WORKER_FAILED_MESSAGE,
  overallProgress,
  type FinalPassReport,
  type RunFinalPass,
} from './final-pass.ts';

const MS = 1_000_000;

const TRANSCRIPT: FinalTranscript = {
  version: 1,
  durationMs: 3000,
  words: [
    { text: 'hello', startMs: 0, endMs: 500, confidence: 1, track: 'mic', speakerId: 'you' },
    { text: 'there', startMs: 500, endMs: 900, confidence: 1, track: 'mic', speakerId: 'you' },
    {
      text: 'hi',
      startMs: 2000,
      endMs: 2400,
      confidence: 1,
      track: 'meeting',
      speakerId: 'speaker-1',
    },
  ],
  turns: [
    { speakerId: 'you', startMs: 0, endMs: 900, text: 'hello there', firstWord: 0, wordCount: 2 },
    { speakerId: 'speaker-1', startMs: 2000, endMs: 2400, text: 'hi', firstWord: 2, wordCount: 1 },
  ],
  speakers: [{ id: 'you', label: 'You', speechMs: 900, embeddingSegments: 0 }],
  spans: [],
  models: { speech: 's', segmentation: 'g', embedding: 'e' },
  timing: { transcribeMs: 1, diarizeMs: 1 },
};

function fakeTool(dir: string, name: string, body: string): string {
  const path = join(dir, name);
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

function hashTree(dir: string): Record<string, string> {
  const hashes: Record<string, string> = {};
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    hashes[path] = createHash('sha256').update(readFileSync(path)).digest('hex');
  }
  return hashes;
}

describe('final pass after Stop', () => {
  it('passes no vocabulary hint while hints are off', async () => {
    library.vocabulary.remember({ term: 'Rosmont' });
    library.vocabulary.update(library.vocabulary.remember({ term: 'Quillon' }).id, {
      enabled: false,
    });
    const { id } = await sealedMeeting();
    let hint: string | undefined;
    await runQueue(id, async (input) => {
      hint = input.vocabularyHint;
      return TRANSCRIPT;
    });
    expect(hint).toBe('');
  });

  it('logs one speaker-diagnostics line per pass, with no text or names', async () => {
    const { id } = await sealedMeeting('Quarterly budget');
    await runQueue(id, async (input) => {
      input.onDiagnostics?.({
        clustersBefore: 3,
        clustersAfter: 2,
        clusterSecondsBefore: '120:45:8',
        clusterSecondsAfter: '120:53',
        closestRawSimilarity: 0.71,
        closestFinalSimilarity: 0.46,
        mergeLine: 0.65,
        minSpeakerSeconds: 30,
        shortSpeakerSeconds: -1,
        shortMergeLine: 0.65,
        speechModel: 'ggml-large-v3-turbo-q5_0.bin',
        segmentationModel: 'model.int8.onnx',
        embeddingModel: 'eres2net.onnx',
      });
      return TRANSCRIPT;
    });
    await library.logger.flush();
    const dir = join(root, 'library', 'logs');
    const body = readdirSync(dir)
      .map((f) => readFileSync(join(dir, f), 'utf8'))
      .join('');
    const lines = body
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Record<string, unknown>)
      .filter((l) => l['event'] === 'final-pass-speakers');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      clustersBefore: 3,
      clustersAfter: 2,
      clusterSecondsBefore: '120:45:8',
      closestFinalSimilarity: 0.46,
      embeddingModel: 'eres2net.onnx',
    });
    expect(body).not.toContain('Quarterly');
  });

  let root: string;
  let library: Library;

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'scrb-final-'));
    library = await Library.open({ root: join(root, 'library') });
  });

  afterEach(() => library.close());

  const sealedMeeting = async (
    title = 'Sync',
    withMicrophone = false,
  ): Promise<{ id: string; audio: string }> => {
    const { id } = await library.createMeeting({ title, status: 'finalPassRunning' });
    const { audio } = library.meetingPaths(id);
    mkdirSync(join(audio, 'meeting'), { recursive: true });
    mkdirSync(join(audio, 'microphone'), { recursive: true });
    writeFileSync(join(audio, 'meeting', '000001.opus'), 'invented audio');
    writeFileSync(
      join(audio, 'meeting', 'chunks.json'),
      JSON.stringify({
        chunks: [{ file: '000001.opus', startNs: 5000 * MS, endNs: 10_000 * MS }],
        gaps: [],
      }),
    );
    if (withMicrophone) {
      writeFileSync(join(audio, 'microphone', '000001.opus'), 'invented microphone audio');
      writeFileSync(
        join(audio, 'microphone', 'chunks.json'),
        JSON.stringify({
          chunks: [{ file: '000001.opus', startNs: 0, endNs: 2_000 * MS }],
          gaps: [],
        }),
      );
    } else {
      writeFileSync(join(audio, 'microphone', 'chunks.json'), '{"chunks":[],"gaps":[]}');
    }
    return { id, audio };
  };

  const runQueue = async (id: string, run: RunFinalPass): Promise<void> => {
    const queue = new FinalPassQueue(library, run);
    queue.enqueue(id);
    await queue.idle();
  };

  it('reads sealed chunks onto the timeline and skips an empty track', async () => {
    const { audio } = await sealedMeeting();
    expect(sealedTracks(audio)).toEqual([
      {
        kind: 'meeting',
        source: {
          chunks: [
            { path: join(audio, 'meeting', '000001.opus'), startMs: 5000, durationMs: 5000 },
          ],
        },
      },
    ]);
  });

  it('gives each segment its track and names a fallback speaker', () => {
    const { segments, speakers } = toModelReplacement(TRANSCRIPT);
    expect(segments.map((s) => [s.track, s.pass, s.words.map((w) => w.text)])).toEqual([
      ['microphone', 'final', ['hello', 'there']],
      ['meeting', 'final', ['hi']],
    ]);
    expect(speakers?.map((s) => [s.id, s.label])).toEqual([
      ['you', 'You'],
      ['speaker-1', 'Speaker 2'],
    ]);
  });

  it('moves the meeting to ready with its transcript, using scratch space outside it', async () => {
    const { id } = await sealedMeeting();
    let workDir = '';
    await runQueue(id, async (input) => {
      workDir = input.workDir;
      return TRANSCRIPT;
    });
    expect((await library.getMeeting(id)).status).toBe('ready');
    expect((await library.readTranscript(id)).segments).toHaveLength(2);
    expect(workDir.startsWith(library.meetingPaths(id).folder)).toBe(false);
  });

  it('passes both saved tracks through the final pass and persists their speaker labels', async () => {
    const { id, audio } = await sealedMeeting('Two tracks', true);
    let inputTracks: Parameters<RunFinalPass>[0]['tracks'] = [];
    await runQueue(id, async (input) => {
      inputTracks = input.tracks;
      return TRANSCRIPT;
    });

    expect(
      inputTracks.map(({ kind, source }) => {
        if (!('chunks' in source)) throw new Error('Expected final-pass inputs from sealed chunks');
        return {
          kind,
          chunks: source.chunks.map(({ path, startMs, durationMs }) => ({
            path,
            startMs,
            durationMs,
          })),
        };
      }),
    ).toEqual([
      {
        kind: 'mic',
        chunks: [{ path: join(audio, 'microphone', '000001.opus'), startMs: 0, durationMs: 2000 }],
      },
      {
        kind: 'meeting',
        chunks: [{ path: join(audio, 'meeting', '000001.opus'), startMs: 5000, durationMs: 5000 }],
      },
    ]);

    const transcript = await library.readTranscript(id);
    expect(transcript.segments.map(({ track, speakerId }) => [track, speakerId])).toEqual([
      ['microphone', 'you'],
      ['meeting', 'speaker-1'],
    ]);
    expect(transcript.speakers.map(({ id: speakerId, label }) => [speakerId, label])).toEqual([
      ['you', 'You'],
      ['speaker-1', 'Speaker 2'],
    ]);
  });

  it('a re-run with user edits on a mic voice tells the pass to skip mic separation', async () => {
    const { id } = await sealedMeeting('Mic edits', true);
    const seen: (boolean | undefined)[] = [];
    const withMic: FinalTranscript = {
      ...TRANSCRIPT,
      words: TRANSCRIPT.words.map((w, i) => (i === 1 ? { ...w, speakerId: 'mic-1' } : w)),
      speakers: [
        ...TRANSCRIPT.speakers,
        { id: 'mic-1', label: 'Speaker 3', speechMs: 400, embeddingSegments: 0 },
      ],
    };
    const run: RunFinalPass = async (input) => {
      seen.push(input.micEdited);
      return withMic;
    };
    await runQueue(id, run);
    await library.renameSpeaker(id, 'mic-1', 'Invented Bo');
    await library.updateMeeting(id, { status: 'finalPassRunning', statusBeforeReprocess: 'ready' });
    await runQueue(id, run);
    expect(seen).toEqual([false, true]);
    expect((await library.readTranscript(id)).speakers.find((s) => s.id === 'mic-1')?.name).toBe(
      'Invented Bo',
    );
  });

  it('calls onReady once the meeting is ready, and a throwing listener does not fail the pass', async () => {
    const { id } = await sealedMeeting();
    const seen: string[] = [];
    const queue = new FinalPassQueue(
      library,
      async () => TRANSCRIPT,
      undefined,
      undefined,
      undefined,
      undefined,
      (meetingId) => {
        seen.push(meetingId);
        throw new Error('listener failed');
      },
    );
    queue.enqueue(id);
    await queue.idle();
    expect(seen).toEqual([id]);
    expect((await library.getMeeting(id)).status).toBe('ready');
  });

  it('does not call onReady when the pass fails', async () => {
    const { id } = await sealedMeeting();
    const seen: string[] = [];
    const queue = new FinalPassQueue(
      library,
      async () => {
        throw new Error('boom');
      },
      undefined,
      undefined,
      undefined,
      undefined,
      (meetingId) => seen.push(meetingId),
    );
    queue.enqueue(id);
    await queue.idle();
    expect(seen).toEqual([]);
  });

  it('reports monotonic real progress and ends with finishing at 1', async () => {
    const { id } = await sealedMeeting();
    const reports: FinalPassReport[] = [];
    const queue = new FinalPassQueue(
      library,
      async ({ onProgress }) => {
        onProgress?.({ phase: 'assembling', fraction: 0.5 });
        onProgress?.({ phase: 'transcribing', fraction: 0.5 });
        onProgress?.({ phase: 'transcribing', fraction: 0.3 });
        onProgress?.({ phase: 'diarizing', fraction: 1 });
        onProgress?.({ phase: 'done', fraction: 1 });
        return TRANSCRIPT;
      },
      undefined,
      undefined,
      undefined,
      (report) => reports.push(report),
    );
    queue.enqueue(id);
    await queue.idle();
    const fractions = reports.map((r) => r.fraction);
    expect(fractions).toEqual([...fractions].sort((a, b) => a - b));
    expect(reports[0]).toMatchObject({ meetingId: id, stage: 'queued', fraction: 0 });
    expect(reports.at(-1)).toMatchObject({ stage: 'finishing', fraction: 1 });
    expect(reports.map((r) => r.stage)).toContain('diarizing');
    expect(new Set(reports.map((r) => r.startedAt)).size).toBe(1);
  });

  it('keeps the latest report while a pass runs and drops it when the pass ends, fails or is cancelled', async () => {
    const ok = await sealedMeeting();
    const failing = await sealedMeeting();
    const cancelled = await sealedMeeting();
    let seenWhileRunning: FinalPassReport | undefined;
    let queue: FinalPassQueue;
    queue = new FinalPassQueue(library, async ({ onProgress }) => {
      onProgress?.({ phase: 'transcribing', fraction: 0.5 });
      seenWhileRunning = queue.currentProgress(ok.id);
      return TRANSCRIPT;
    });
    queue.enqueue(ok.id);
    await queue.idle();
    expect(seenWhileRunning).toMatchObject({ meetingId: ok.id, stage: 'transcribing' });
    expect(seenWhileRunning!.fraction).toBeGreaterThan(0);
    expect(queue.currentProgress(ok.id)).toBeUndefined();

    queue = new FinalPassQueue(library, async ({ onProgress }) => {
      onProgress?.({ phase: 'transcribing', fraction: 0.5 });
      throw new Error('boom');
    });
    queue.enqueue(failing.id);
    await queue.idle();
    expect(queue.currentProgress(failing.id)).toBeUndefined();

    queue = new FinalPassQueue(
      library,
      ({ signal, onProgress }) =>
        new Promise((_, reject) => {
          onProgress?.({ phase: 'transcribing', fraction: 0.2 });
          signal.addEventListener('abort', () => reject(new Error('stopped')));
        }),
    );
    queue.enqueue(cancelled.id);
    await vi.waitFor(() => expect(queue.currentProgress(cancelled.id)).toBeDefined());
    await vi.waitFor(() =>
      expect(queue.currentProgress(cancelled.id)).toMatchObject({ stage: 'transcribing' }),
    );
    expect(queue.currentProgress(cancelled.id)).toMatchObject({ stage: 'transcribing' });
    await queue.shutdown();
    expect(queue.currentProgress(cancelled.id)).toBeUndefined();
  });

  it('stops reporting when the pass fails', async () => {
    const { id } = await sealedMeeting();
    const reports: FinalPassReport[] = [];
    const queue = new FinalPassQueue(
      library,
      async ({ onProgress }) => {
        onProgress?.({ phase: 'transcribing', fraction: 0.5 });
        throw new Error('boom');
      },
      undefined,
      undefined,
      undefined,
      (report) => reports.push(report),
    );
    queue.enqueue(id);
    await queue.idle();
    expect(reports.map((r) => r.stage)).toEqual(['queued', 'transcribing']);
    expect((await library.getMeeting(id)).status).toBe('transcriptionFailed');
  });

  it('keeps a finished meeting readable when its re-run fails, and clears the marker on success', async () => {
    const { id } = await sealedMeeting();
    await library.updateMeeting(id, { status: 'recovered', statusBeforeReprocess: 'recovered' });
    const failing = new FinalPassQueue(library, async () => {
      throw new Error('boom');
    });
    failing.enqueue(id);
    await failing.idle();
    expect(await library.getMeeting(id)).toMatchObject({
      status: 'recovered',
      statusBeforeReprocess: null,
      transcriptionFailure: null,
    });
    await library.updateMeeting(id, { status: 'finalPassRunning', statusBeforeReprocess: 'ready' });
    const working = new FinalPassQueue(library, async () => TRANSCRIPT);
    working.enqueue(id);
    await working.idle();
    expect(await library.getMeeting(id)).toMatchObject({
      status: 'ready',
      statusBeforeReprocess: null,
    });
  });

  it('restores the old status when a queued re-run loses its audio while waiting', async () => {
    const first = await sealedMeeting('First');
    const { id, audio } = await sealedMeeting('Re-run');
    // The re-run meeting already has a finished transcript from an earlier pass.
    await runQueue(id, async () => TRANSCRIPT);
    const before = await library.readTranscript(id);
    expect(before.segments.length).toBeGreaterThan(0);
    await library.updateMeeting(id, { status: 'finalPassRunning', statusBeforeReprocess: 'ready' });
    let release: () => void = () => undefined;
    const run = vi.fn(async () => {
      await new Promise<void>((resolve) => (release = resolve));
      return TRANSCRIPT;
    });
    const queue = new FinalPassQueue(library, run);
    queue.enqueue(first.id);
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    queue.enqueue(id);
    rmSync(audio, { recursive: true, force: true });
    release();
    await queue.idle();
    expect(run).toHaveBeenCalledTimes(1);
    expect(await library.getMeeting(id)).toMatchObject({
      status: 'ready',
      statusBeforeReprocess: null,
    });
    expect(await library.readTranscript(id)).toEqual(before);
  });

  it('reports a meeting busy until the pass and matching finish', async () => {
    const { id } = await sealedMeeting();
    let release: () => void = () => undefined;
    let started = false;
    const matching = async () => {
      started = true;
      await new Promise<void>((resolve) => (release = resolve));
      return undefined;
    };
    const queue = new FinalPassQueue(
      library,
      async () => TRANSCRIPT,
      undefined,
      (() => matching) as never,
    );
    expect(queue.isBusy(id)).toBe(false);
    queue.enqueue(id);
    expect(queue.isBusy(id)).toBe(true);
    await vi.waitFor(async () => expect((await library.getMeeting(id)).status).toBe('ready'));
    // Matching starts after the status flips; releasing earlier would be lost and hang the queue.
    await vi.waitFor(() => expect(started).toBe(true));
    expect(queue.isBusy(id)).toBe(true);
    release();
    await queue.idle();
    expect(queue.isBusy(id)).toBe(false);
  });

  it('has work from enqueue until the pass and matching finish', async () => {
    const { id } = await sealedMeeting();
    const queue = new FinalPassQueue(library, async () => TRANSCRIPT);
    expect(queue.hasWork()).toBe(false);
    queue.enqueue(id);
    expect(queue.hasWork()).toBe(true);
    await queue.idle();
    expect(queue.hasWork()).toBe(false);
  });

  it('stops reporting when the pass is cancelled', async () => {
    const { id } = await sealedMeeting();
    const reports: FinalPassReport[] = [];
    let late: (() => void) | undefined;
    const queue = new FinalPassQueue(
      library,
      ({ signal, onProgress }) =>
        new Promise((_, reject) => {
          onProgress?.({ phase: 'transcribing', fraction: 0.2 });
          late = () => onProgress?.({ phase: 'transcribing', fraction: 0.9 });
          signal.addEventListener('abort', () => reject(new Error('stopped')));
        }),
      undefined,
      undefined,
      undefined,
      (report) => reports.push(report),
    );
    queue.enqueue(id);
    await vi.waitFor(() => expect(late).toBeDefined());
    await queue.shutdown();
    late?.();
    expect(reports.map((r) => r.stage)).toEqual(['queued', 'transcribing']);
    expect(reports.at(-1)!.fraction).toBeLessThan(0.9);
  });

  it('maps every phase inside 0..1 and in order', () => {
    const points = [
      overallProgress('assembling', 0),
      overallProgress('transcribing', 0),
      overallProgress('transcribing', 1),
      overallProgress('diarizing', 0),
      overallProgress('diarizing', 1),
      overallProgress('done', 1),
    ].map((p) => p.fraction);
    expect(points).toEqual([...points].sort((a, b) => a - b));
    expect(points[0]).toBe(0);
    expect(points.at(-1)!).toBeLessThan(1);
    expect(overallProgress('transcribing', Number.NaN).fraction).toBe(0.05);
  });

  it('runs meetings one at a time', async () => {
    const first = await sealedMeeting('One');
    const second = await sealedMeeting('Two');
    let active = 0;
    let most = 0;
    const queue = new FinalPassQueue(library, async () => {
      most = Math.max(most, ++active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      return TRANSCRIPT;
    });
    queue.enqueue(first.id);
    queue.enqueue(second.id);
    await queue.idle();
    expect(most).toBe(1);
    expect((await library.getMeeting(second.id)).status).toBe('ready');
  });

  it('fails clearly and keeps the audio when the config is unreadable', async () => {
    const { id, audio } = await sealedMeeting();
    const before = hashTree(audio);
    await runQueue(id, createFinalPassRunner(join(root, 'absent.json')));
    expect(await library.getMeeting(id)).toMatchObject({
      status: 'transcriptionFailed',
      transcriptionFailure: MISSING_TOOLS_MESSAGE,
    });
    expect(hashTree(audio)).toEqual(before);
  });

  it('fails clearly when a tool or model is missing', async () => {
    const { id } = await sealedMeeting();
    const config = join(root, 'config.json');
    const ffmpeg = fakeTool(root, 'ffmpeg', 'exit 0');
    writeFileSync(config, JSON.stringify({ tools: { ffmpeg }, models: {} }));
    await runQueue(id, createFinalPassRunner(config));
    expect((await library.getMeeting(id)).transcriptionFailure).toBe(MISSING_TOOLS_MESSAGE);
  });

  it('leaves saved audio byte for byte when a worker process is killed', async () => {
    const { id, audio } = await sealedMeeting();
    const before = hashTree(audio);
    const model = join(root, 'model');
    writeFileSync(model, 'invented');
    const config = join(root, 'config.json');
    writeFileSync(
      config,
      JSON.stringify({
        tools: {
          ffmpeg: fakeTool(root, 'ffmpeg', 'head -c 3200 /dev/zero'),
          whisperCli: fakeTool(root, 'whisper-cli', 'kill -9 $$'),
          sherpaSidecar: fakeTool(root, 'scrb-sherpa', 'exit 1'),
        },
        models: { speechFinal: model, vad: model, segmentation: model, embedding: model },
      }),
    );
    await runQueue(id, createFinalPassRunner(config));
    expect(await library.getMeeting(id)).toMatchObject({
      status: 'transcriptionFailed',
      transcriptionFailure: WORKER_FAILED_MESSAGE,
    });
    expect(hashTree(audio)).toEqual(before);
  });

  it('removes scratch files when the pass fails before it starts', async () => {
    const { id } = await sealedMeeting();
    const scratch = join(library.meetingCache(id), 'final-pass');
    await runQueue(id, async ({ workDir }) => {
      mkdirSync(workDir, { recursive: true });
      writeFileSync(join(workDir, 'track-0.wav'), 'invented');
      throw new Error('no tools');
    });
    expect(existsSync(scratch)).toBe(false);
  });

  it('retries a locked scratch removal, then logs only the code and leaves a sweepable leftover', async () => {
    const { id } = await sealedMeeting();
    const scratch = join(library.meetingCache(id), 'final-pass');
    let calls = 0;
    const flaky = async () => {
      calls += 1;
      if (calls < 2) throw Object.assign(new Error(`EBUSY ${scratch}`), { code: 'EBUSY' });
    };
    expect(await removeScratchDir(library, id, scratch, flaky, 1)).toBe(true);
    expect(calls).toBe(2);

    const stuck = async () => {
      throw Object.assign(new Error(`EPERM ${scratch}`), { code: 'EPERM' });
    };
    expect(await removeScratchDir(library, id, scratch, stuck, 1)).toBe(false);
    await library.logger.flush();
    const dir = join(root, 'library', 'logs');
    const body = readdirSync(dir)
      .map((f) => readFileSync(join(dir, f), 'utf8'))
      .join('');
    const lines = body
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Record<string, unknown>)
      .filter((l) => l['event'] === 'final-pass-scratch-left');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ meetingId: id, code: 'EPERM', attempts: 3 });
    expect(JSON.stringify(lines[0])).not.toContain(scratch);
  });

  it('sweeps leftover scratch at start but not for a pass that is being resumed', async () => {
    const a = await sealedMeeting();
    const b = await sealedMeeting();
    const dirs = [a.id, b.id].map((id) => join(library.meetingCache(id), 'final-pass'));
    for (const d of dirs) {
      mkdirSync(d, { recursive: true });
      writeFileSync(join(d, 'track-0.wav'), 'invented');
    }
    await sweepFinalPassScratch(library, new Set([b.id]));
    expect(existsSync(dirs[0]!)).toBe(false);
    expect(existsSync(dirs[1]!)).toBe(true);
  });

  it('marks a damaged chunk list failed rather than leaving it running', async () => {
    const { id, audio } = await sealedMeeting();
    writeFileSync(join(audio, 'meeting', 'chunks.json'), '{');
    await runQueue(id, async () => TRANSCRIPT);
    expect((await library.getMeeting(id)).status).toBe('transcriptionFailed');
  });

  it('skips the tools when nothing was recorded', async () => {
    const { id } = await library.createMeeting({ title: 'Empty', status: 'finalPassRunning' });
    await runQueue(id, async () => {
      throw new Error('should not run');
    });
    expect((await library.getMeeting(id)).status).toBe('ready');
  });

  it('starts no worker when shutdown lands during the last read before dispatch', async () => {
    const { id } = await sealedMeeting();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let reading = false;
    const realRead = library.readTranscript.bind(library);
    vi.spyOn(library, 'readTranscript').mockImplementation(async (meetingId) => {
      reading = true;
      await gate;
      return realRead(meetingId);
    });
    const run = vi.fn<RunFinalPass>(async () => TRANSCRIPT);
    const queue = new FinalPassQueue(library, run);
    queue.enqueue(id);
    await vi.waitFor(() => expect(reading).toBe(true));
    const closing = queue.shutdown();
    release();
    await closing;
    expect(run).not.toHaveBeenCalled();
    expect(queue.hasWork()).toBe(false);
    expect((await library.getMeeting(id)).status).toBe('finalPassRunning');
  });

  it('keeps the meeting running on shutdown, so the next launch resumes it', async () => {
    const { id } = await sealedMeeting();
    let started = false;
    const queue = new FinalPassQueue(
      library,
      ({ signal }) =>
        new Promise((_, reject) => {
          started = true;
          signal.addEventListener('abort', () => reject(new Error('stopped')));
        }),
    );
    queue.enqueue(id);
    await vi.waitFor(() => expect(started).toBe(true));
    await queue.shutdown();
    expect((await library.getMeeting(id)).status).toBe('finalPassRunning');

    await library.close();
    library = await Library.open({ root: join(root, 'library') });
    const next = new FinalPassQueue(library, async () => TRANSCRIPT);
    await resumeFinalPasses(library, next);
    await next.idle();
    expect((await library.getMeeting(id)).status).toBe('ready');
  });

  it('removes leftover scratch of a finished meeting on relaunch, but not of a resumed pass', async () => {
    const resumed = await sealedMeeting();
    const finished = await sealedMeeting();
    await library.updateMeeting(finished.id, { status: 'ready' });
    const scratch = (id: string) => join(library.meetingCache(id), 'final-pass');
    for (const id of [resumed.id, finished.id]) {
      mkdirSync(scratch(id), { recursive: true });
      writeFileSync(join(scratch(id), 'track-0.wav'), 'invented');
    }
    await library.close();
    library = await Library.open({ root: join(root, 'library') });
    expect(library.openReport.interruptedFinalPasses).toEqual([resumed.id]);
    let resumedScratchAtStart = false;
    const next = new FinalPassQueue(library, async ({ workDir }) => {
      resumedScratchAtStart = existsSync(join(workDir, 'track-0.wav'));
      return TRANSCRIPT;
    });
    await resumeFinalPasses(library, next);
    await next.idle();
    expect(existsSync(scratch(finished.id))).toBe(false);
    expect(resumedScratchAtStart).toBe(true);
  });

  describe('progress of finished stages', () => {
    const progressOf = (id: string) => join(library.meetingCache(id), 'final-pass-progress');
    const saveStage = (dir: string | undefined) => {
      mkdirSync(dir!, { recursive: true });
      writeFileSync(join(dir!, 'words-0.json'), 'invented');
    };
    const stoppedAfterOneStage =
      (saved: () => void): RunFinalPass =>
      ({ progressDir, signal }) =>
        new Promise((_, reject) => {
          saveStage(progressDir);
          signal.addEventListener('abort', () => reject(new Error('stopped')));
          saved();
        });

    it('survives a quit and is removed once the resumed pass succeeds', async () => {
      const { id } = await sealedMeeting();
      const saved = vi.fn();
      const queue = new FinalPassQueue(library, stoppedAfterOneStage(saved));
      queue.enqueue(id);
      await vi.waitFor(() => expect(saved).toHaveBeenCalled());
      await queue.shutdown();
      await library.close();
      library = await Library.open({ root: join(root, 'library') });
      let kept = false;
      const next = new FinalPassQueue(library, async ({ progressDir }) => {
        kept = existsSync(join(progressDir!, 'words-0.json'));
        return TRANSCRIPT;
      });
      await resumeFinalPasses(library, next);
      await next.idle();
      expect(kept).toBe(true);
      expect((await library.getMeeting(id)).status).toBe('ready');
      expect(existsSync(progressOf(id))).toBe(false);
    });

    it('survives a new recording', async () => {
      const { id } = await sealedMeeting();
      const saved = vi.fn();
      const first = stoppedAfterOneStage(saved);
      const kept: boolean[] = [];
      const queue = new FinalPassQueue(library, async (input) => {
        kept.push(existsSync(join(input.progressDir!, 'words-0.json')));
        return kept.length === 1 ? first(input) : TRANSCRIPT;
      });
      queue.enqueue(id);
      await vi.waitFor(() => expect(saved).toHaveBeenCalled());
      queue.pauseForRecording();
      await vi.waitFor(() => expect(queue.currentProgress(id)?.stage).toBe('queued'));
      queue.resumeAfterRecording();
      await queue.idle();
      expect(kept).toEqual([false, true]);
      expect(existsSync(progressOf(id))).toBe(false);
    });

    it('is removed when the pass fails, so a retry starts clean', async () => {
      const { id } = await sealedMeeting();
      await runQueue(id, async ({ progressDir }) => {
        saveStage(progressDir);
        throw new Error('invented');
      });
      expect((await library.getMeeting(id)).status).toBe('transcriptionFailed');
      expect(existsSync(progressOf(id))).toBe(false);
    });

    it('is swept at start for a meeting whose pass is over', async () => {
      const { id } = await sealedMeeting();
      saveStage(progressOf(id));
      await sweepFinalPassScratch(library, new Set());
      expect(existsSync(progressOf(id))).toBe(false);
    });
  });

  it('ends an interrupted pass when transcription is not turned on', async () => {
    const { id } = await sealedMeeting();
    await library.close();
    library = await Library.open({ root: join(root, 'library') });
    await resumeFinalPasses(library, null);
    expect(await library.getMeeting(id)).toMatchObject({
      status: 'transcriptionFailed',
      transcriptionFailure: NOT_ENABLED_MESSAGE,
    });
  });

  describe('recording priority', () => {
    /** A run that waits for its signal and reports how it ended. */
    const blockingRun = (started: () => void, ended: string[]): RunFinalPass =>
      (({ signal }: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          started();
          signal.addEventListener('abort', () => {
            ended.push('aborted');
            reject(signal.reason);
          });
        })) as unknown as RunFinalPass;

    it('defers the running pass when a recording starts, publishes nothing, and runs it again after', async () => {
      const { id } = await sealedMeeting();
      const ended: string[] = [];
      let calls = 0;
      const reports: FinalPassReport[] = [];
      let release = (): void => undefined;
      const started = new Promise<void>((resolve) => (release = resolve));
      const run: RunFinalPass = async (options) => {
        calls += 1;
        if (calls === 1) return blockingRun(release, ended)(options);
        return TRANSCRIPT;
      };
      const queue = new FinalPassQueue(library, run, undefined, undefined, undefined, (report) =>
        reports.push(report),
      );
      queue.enqueue(id);
      await started;
      queue.pauseForRecording();
      await vi.waitFor(() => expect(ended).toEqual(['aborted']));
      await vi.waitFor(() => expect(queue.currentProgress(id)?.stage).toBe('queued'));
      // Deferred, not failed: status unchanged, still busy, nothing written, nothing started.
      expect((await library.getMeeting(id)).status).toBe('finalPassRunning');
      expect((await library.getMeeting(id)).transcriptionFailure ?? null).toBeNull();
      expect(queue.isBusy(id)).toBe(true);
      expect(calls).toBe(1);
      queue.resumeAfterRecording();
      await queue.idle();
      expect(calls).toBe(2);
      expect((await library.getMeeting(id)).status).toBe('ready');
    });

    it('a recording starting during speaker work aborts the run signal and requeues', async () => {
      const { id } = await sealedMeeting();
      let calls = 0;
      let seen: AbortSignal | undefined;
      let release = (): void => undefined;
      const started = new Promise<void>((resolve) => (release = resolve));
      const run: RunFinalPass = async ({ signal, onProgress }) => {
        calls += 1;
        if (calls > 1) return TRANSCRIPT;
        seen = signal;
        onProgress?.({ phase: 'transcribing', fraction: 1 });
        onProgress?.({ phase: 'diarizing', fraction: 0.4 });
        release();
        await new Promise<void>((_resolve, reject) =>
          signal?.addEventListener('abort', () => reject(signal.reason)),
        );
        return TRANSCRIPT;
      };
      const queue = new FinalPassQueue(library, run);
      queue.enqueue(id);
      await started;
      expect(seen?.aborted).toBe(false);
      queue.pauseForRecording();
      await vi.waitFor(() => expect(queue.currentProgress(id)?.stage).toBe('queued'));
      expect(seen?.aborted).toBe(true);
      expect((await library.getMeeting(id)).status).toBe('finalPassRunning');
      queue.resumeAfterRecording();
      await queue.idle();
      expect(calls).toBe(2);
      expect((await library.getMeeting(id)).status).toBe('ready');
    });

    it('starts nothing while a recording is active, then runs the queue in order', async () => {
      const first = await sealedMeeting('First');
      const second = await sealedMeeting('Second');
      const order: string[] = [];
      const run: RunFinalPass = async ({ workDir }) => {
        order.push(workDir);
        return TRANSCRIPT;
      };
      const queue = new FinalPassQueue(library, run);
      queue.pauseForRecording();
      queue.enqueue(first.id);
      queue.enqueue(second.id);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(order).toEqual([]);
      queue.resumeAfterRecording();
      await queue.idle();
      expect(order).toHaveLength(2);
      expect(order[0]).toContain(first.id);
      expect(order[1]).toContain(second.id);
    });

    it('survives repeated recordings and still finishes once', async () => {
      const { id } = await sealedMeeting();
      let calls = 0;
      let release = (): void => undefined;
      let started = new Promise<void>((resolve) => (release = resolve));
      const run: RunFinalPass = async (options) => {
        calls += 1;
        if (calls <= 2) return blockingRun(release, [])(options);
        return TRANSCRIPT;
      };
      const queue = new FinalPassQueue(library, run);
      queue.enqueue(id);
      for (let cycle = 0; cycle < 2; cycle += 1) {
        await started;
        started = new Promise<void>((resolve) => (release = resolve));
        queue.pauseForRecording();
        await vi.waitFor(() => expect(queue.currentProgress(id)?.stage).toBe('queued'));
        queue.resumeAfterRecording();
      }
      await queue.idle();
      expect(calls).toBe(3);
      expect((await library.getMeeting(id)).status).toBe('ready');
    });

    it('does not turn a normal failure into a deferral', async () => {
      const { id } = await sealedMeeting();
      const queue = new FinalPassQueue(library, async () => {
        throw new Error('boom');
      });
      queue.enqueue(id);
      await queue.idle();
      expect((await library.getMeeting(id)).status).toBe('transcriptionFailed');
    });

    it('shutdown during a pause or a deferral ends the queue and leaves the status for next launch', async () => {
      const { id } = await sealedMeeting();
      const ended: string[] = [];
      let release = (): void => undefined;
      const started = new Promise<void>((resolve) => (release = resolve));
      const queue = new FinalPassQueue(library, blockingRun(release, ended));
      queue.enqueue(id);
      await started;
      queue.pauseForRecording();
      await vi.waitFor(() => expect(queue.currentProgress(id)?.stage).toBe('queued'));
      await queue.shutdown();
      await queue.idle();
      expect((await library.getMeeting(id)).status).toBe('finalPassRunning');
      expect(queue.hasWork()).toBe(false);
    });

    it('a recording starting while the result is being written does not cut it in half', async () => {
      const { id } = await sealedMeeting();
      const queue = new FinalPassQueue(library, async () => TRANSCRIPT);
      const original = library.applyFinalPass.bind(library);
      let paused = false;
      library.applyFinalPass = (async (...args: Parameters<typeof original>) => {
        queue.pauseForRecording();
        paused = true;
        return original(...args);
      }) as typeof library.applyFinalPass;
      queue.enqueue(id);
      await queue.idle();
      expect(paused).toBe(true);
      expect((await library.getMeeting(id)).status).toBe('ready');
    });
  });
});
