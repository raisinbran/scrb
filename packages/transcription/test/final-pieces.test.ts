import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  decoded: [] as number[],
  stopAt: -1,
  vadFails: false,
  speech: [] as { startMs: number; endMs: number }[],
  audio: [] as Buffer[],
}));
vi.mock('../src/whisper.js', () => ({
  detectSpeech: vi.fn(async () => {
    if (h.vadFails) throw new Error('no detector');
    return h.speech;
  }),
  transcribeWholeFile: vi.fn(async (_tools: unknown, wav: string) => {
    if (h.decoded.length === h.stopAt) throw new Error('stopped');
    h.audio.push(readFileSync(wav).subarray(44));
    // The piece's length in milliseconds, read back from what was written.
    const ms = readFileSync(wav).readUInt32LE(40) / 32;
    h.decoded.push(ms);
    return [{ text: 'word', startMs: 1000, endMs: 2000, confidence: 0.9 }];
  }),
}));

const { pieceCuts, transcribeInPieces } = await import('../src/finalPieces.js');
const { runFinalPass } = await import('../src/finalPass.js');
const { wavHeader } = await import('../src/audio.js');
type Options = import('../src/finalPass.js').FinalPassOptions;

const MIN = 60_000;
/** Speech to 40 minutes, with a four-second pause around each time given. */
const pausesAt = (...times: number[]) =>
  [...times, 40 * MIN].map((end, i) => ({
    startMs: i === 0 ? 0 : times[i - 1]! + 2000,
    endMs: end === 40 * MIN ? end : end - 2000,
  }));

describe('pieceCuts', () => {
  it('leaves a track of 12 minutes or less whole', () => {
    expect(pieceCuts([], 12 * MIN)).toEqual([0, 12 * MIN]);
  });

  it('cuts in the longest pause between 8 and 12 minutes', () => {
    const speech = [
      { startMs: 0, endMs: 5 * MIN },
      // Longer, but too early to use.
      { startMs: 6 * MIN, endMs: 9 * MIN },
      { startMs: 9 * MIN + 2000, endMs: 11 * MIN },
      { startMs: 11 * MIN + 6000, endMs: 15 * MIN },
    ];
    expect(pieceCuts(speech, 15 * MIN)).toEqual([0, 11 * MIN + 3000, 15 * MIN]);
  });

  it('never cuts speech: waits for the next pause, or keeps the track whole', () => {
    const unbroken = [{ startMs: 0, endMs: 25 * MIN }];
    expect(pieceCuts(unbroken, 25 * MIN)).toEqual([0, 25 * MIN]);
    const late = [
      { startMs: 0, endMs: 14 * MIN },
      { startMs: 14 * MIN + 1000, endMs: 25 * MIN },
    ];
    expect(pieceCuts(late, 25 * MIN)).toEqual([0, 14 * MIN + 500, 25 * MIN]);
  });

  it('cuts inside a long silence that runs past the window', () => {
    expect(pieceCuts([], 25 * MIN)).toEqual([0, 10 * MIN, 20 * MIN, 25 * MIN]);
  });
});

describe('runFinalPass on a long track', () => {
  let dir: string;
  const file = (name: string) => join(dir, name);
  const length = 25 * MIN;
  beforeEach(() => {
    h.decoded = [];
    h.audio = [];
    h.stopAt = -1;
    h.vadFails = false;
    h.speech = pausesAt(9 * MIN, 19 * MIN);
    dir = mkdtempSync(join(tmpdir(), 'scrb-fp-pieces-'));
    for (const name of ['speech', 'vad', 'seg', 'emb', 'whisper', 'sherpa'])
      writeFileSync(file(name), 'invented');
    writeFileSync(
      file('mic.wav'),
      Buffer.concat([wavHeader(length * 32), Buffer.alloc(length * 32)]),
    );
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const options = (): Options => ({
    tools: { whisperCli: file('whisper') } as never,
    models: {
      speechFinal: file('speech'),
      vad: file('vad'),
      segmentation: file('seg'),
      embedding: file('emb'),
    } as never,
    tracks: [{ kind: 'mic' as const, source: { wavPath: file('mic.wav') } }],
    workDir: file('work'),
    progressDir: file('progress'),
    micSeparation: false,
  });
  const starts = async (o = options()) => (await runFinalPass(o)).words.map((w) => w.startMs);

  it('resumes after the last finished piece and places words on the track', async () => {
    h.stopAt = 1;
    await expect(runFinalPass(options())).rejects.toThrow('stopped');
    expect(h.decoded).toEqual([9 * MIN]);
    expect(readdirSync(file('progress'))).toEqual(['words-0-piece-0.json']);

    h.stopAt = -1;
    h.decoded = [];
    const fractions: number[] = [];
    const resumed = await starts({
      ...options(),
      onProgress: (p) => p.phase === 'transcribing' && fractions.push(p.fraction),
    });
    expect(h.decoded).toEqual([10 * MIN, 6 * MIN]);
    expect(resumed).toEqual([1000, 9 * MIN + 1000, 19 * MIN + 1000]);
    expect(fractions[0]).toBeCloseTo(9 / 25);
    expect(fractions).toEqual([...fractions].sort((a, b) => a - b));
  });

  it('transcribes whole when pauses cannot be found', async () => {
    h.vadFails = true;
    expect(await starts()).toEqual([1000]);
    expect(h.decoded).toEqual([length]);
  });

  const pieces = () =>
    transcribeInPieces({} as never, file('mic.wav'), dir, {
      model: file('speech'),
      vadModel: file('vad'),
      keep: (_index, _range, decode) => decode(),
    });

  it('gives the pieces every sample once, in order', async () => {
    // Numbered samples, ending part of the way through a millisecond.
    const pcm = Buffer.alloc(length * 32 + 14);
    for (let i = 0; i < pcm.length; i += 2) pcm.writeUInt16LE((i / 2) % 65_521, i);
    writeFileSync(file('mic.wav'), Buffer.concat([wavHeader(pcm.length), pcm]));
    await pieces();
    expect(h.audio).toHaveLength(3);
    expect(Buffer.concat(h.audio).equals(pcm)).toBe(true);
    expect(readdirSync(dir)).not.toContain('piece.wav');
  });

  it('removes the piece when stopped or when it cannot be written', async () => {
    h.stopAt = 1;
    await expect(pieces()).rejects.toThrow('stopped');
    expect(readdirSync(dir)).not.toContain('piece.wav');

    // A header that promises more audio than the file holds.
    writeFileSync(file('mic.wav'), Buffer.concat([wavHeader(length * 32), Buffer.alloc(32)]));
    h.stopAt = -1;
    await expect(pieces()).rejects.toThrow('track ended');
    expect(readdirSync(dir)).not.toContain('piece.wav');
  });

  it('keeps finished pieces when only the thread count changes', async () => {
    h.stopAt = 1;
    await expect(runFinalPass({ ...options(), threads: 4 })).rejects.toThrow('stopped');
    h.stopAt = -1;
    h.decoded = [];
    await runFinalPass({ ...options(), threads: 2 });
    expect(h.decoded).toEqual([10 * MIN, 6 * MIN]);
  });
});
