import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  decoded: [] as number[],
  stopAt: -1,
  vadFails: false,
  speech: [] as { startMs: number; endMs: number }[],
}));
vi.mock('../src/whisper.js', () => ({
  detectSpeech: vi.fn(async () => {
    if (h.vadFails) throw new Error('no detector');
    return h.speech;
  }),
  transcribeWholeFile: vi.fn(async (_tools: unknown, wav: string) => {
    if (h.decoded.length === h.stopAt) throw new Error('stopped');
    // The piece's length in milliseconds, read back from what was written.
    const ms = readFileSync(wav).readUInt32LE(40) / 32;
    h.decoded.push(ms);
    return [{ text: 'word', startMs: 1000, endMs: 2000, confidence: 0.9 }];
  }),
}));

const { pieceCuts } = await import('../src/finalPieces.js');
const { runFinalPass } = await import('../src/finalPass.js');
const { wavHeader } = await import('../src/audio.js');
type Options = import('../src/finalPass.js').FinalPassOptions;

const MIN = 60_000;
const pauseAt = (ms: number, length: number) => [
  { startMs: 0, endMs: ms - length / 2 },
  { startMs: ms + length / 2, endMs: 40 * MIN },
];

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

  it('cuts at 10 minutes when nothing pauses', () => {
    expect(pieceCuts([], 25 * MIN)).toEqual([0, 10 * MIN, 20 * MIN, 25 * MIN]);
  });
});

describe('runFinalPass on a long track', () => {
  let dir: string;
  const file = (name: string) => join(dir, name);
  const length = 25 * MIN;
  beforeEach(() => {
    h.decoded = [];
    h.stopAt = -1;
    h.vadFails = false;
    h.speech = pauseAt(9 * MIN, 4000);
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
});
