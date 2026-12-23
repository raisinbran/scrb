import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ ran: [] as string[], stopAt: '' }));
const step = (name: string): void => {
  h.ran.push(name);
  if (h.stopAt === name) throw new Error('stopped');
};
vi.mock('../src/whisper.js', () => ({
  transcribeWholeFile: vi.fn(async (_tools: unknown, wav: string) => {
    const track = wav.endsWith('mic.wav') ? 'mic' : 'meeting';
    step(`words ${track}`);
    return [
      { text: `${track} words`, startMs: track === 'mic' ? 0 : 5000, endMs: 6000, confidence: 0.9 },
    ];
  }),
}));
vi.mock('../src/sherpa.js', () => ({
  SherpaWorker: {
    start: async () => ({
      diarizeFile: async () => {
        step('voices');
        return [
          { start: 5, end: 8, speaker: 0 },
          { start: 9, end: 12, speaker: 1 },
        ];
      },
      embedSpans: async (_wav: string, spans: unknown[]) =>
        spans.map((_, i) => (i === 0 ? [0.1, 0.7] : null)),
      close: async () => undefined,
      kill: () => undefined,
    }),
  },
}));

const { runFinalPass } = await import('../src/finalPass.js');
type Options = import('../src/finalPass.js').FinalPassOptions;

describe('runFinalPass saved progress', () => {
  let dir: string;
  const file = (name: string) => join(dir, name);
  beforeEach(() => {
    h.ran = [];
    h.stopAt = '';
    dir = mkdtempSync(join(tmpdir(), 'scrb-fp-progress-'));
    for (const name of [
      'mic.wav',
      'meeting.wav',
      'speech',
      'vad',
      'seg',
      'emb',
      'whisper',
      'sherpa',
      'filter',
    ])
      writeFileSync(file(name), 'invented');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const options = (): Options => ({
    tools: { whisperCli: file('whisper'), sherpaSidecar: file('sherpa') } as never,
    models: {
      speechFinal: file('speech'),
      vad: file('vad'),
      segmentation: file('seg'),
      embedding: file('emb'),
    } as never,
    tracks: [
      { kind: 'mic' as const, source: { wavPath: file('mic.wav') } },
      { kind: 'meeting' as const, source: { wavPath: file('meeting.wav') } },
    ],
    workDir: file('work'),
    progressDir: file('progress'),
    micSeparation: false,
  });
  const ALL = ['words mic', 'words meeting', 'voices'];
  const stopAt = async (name: string) => {
    h.stopAt = name;
    await expect(runFinalPass(options())).rejects.toThrow('stopped');
    h.stopAt = '';
    h.ran = [];
  };
  const withoutTiming = async (o: Options = options()) => ({
    ...(await runFinalPass(o)),
    timing: null,
  });

  it('repeats only the stage it was stopped in and gives the same transcript', async () => {
    const uninterrupted = await withoutTiming({ ...options(), progressDir: file('other') });
    await stopAt('words meeting');
    const fractions: number[] = [];
    const resumed = await withoutTiming({
      ...options(),
      onProgress: ({ phase, fraction }) => {
        if (phase === 'transcribing') fractions.push(fraction);
      },
    });
    expect(h.ran).toEqual(['words meeting', 'voices']);
    expect(resumed).toEqual(uninterrupted);
    expect(fractions[0]).toBe(0.5);

    h.ran = [];
    expect(await withoutTiming()).toEqual(uninterrupted);
    expect(h.ran).toEqual([]);
  });

  it('keeps nothing without a progress folder', async () => {
    const plain = options();
    delete plain.progressDir;
    await runFinalPass(plain);
    h.ran = [];
    await runFinalPass(plain);
    expect(h.ran).toEqual(ALL);
  });

  it('redoes only the stages whose audio, model or word list changed', async () => {
    await runFinalPass(options());
    const rerun = async (extra = {}) => {
      h.ran = [];
      await runFinalPass({ ...options(), ...extra });
      return h.ran;
    };
    writeFileSync(file('mic.wav'), 'a longer invented track');
    expect(await rerun()).toEqual(['words mic']);
    writeFileSync(file('speech'), 'another invented model');
    expect(await rerun()).toEqual(['words mic', 'words meeting']);
    writeFileSync(file('emb'), 'another invented model');
    expect(await rerun()).toEqual(['voices']);
    expect(await rerun({ vocabularyHint: 'Zorbex' })).toEqual(['words mic', 'words meeting']);
  });

  it('redoes only the stages whose tool or graphics card setting changed', async () => {
    await runFinalPass(options());
    const rerun = async (extra: Partial<Options> = {}) => {
      h.ran = [];
      await runFinalPass({ ...options(), ...extra });
      return h.ran;
    };
    writeFileSync(file('whisper'), 'an updated invented tool');
    expect(await rerun()).toEqual(['words mic', 'words meeting']);
    writeFileSync(file('sherpa'), 'an updated invented tool');
    expect(await rerun()).toEqual(['voices']);
    expect(await rerun({ useGpu: false })).toEqual(['words mic', 'words meeting']);
    expect(await rerun({ useGpu: false })).toEqual([]);

    const settings = { noiseSuppression: 'off', echoCancellation: false, autoGain: true } as const;
    const filtered = { useGpu: false, noiseFilter: { helperPath: file('filter'), settings } };
    expect(await rerun(filtered)).toEqual(['words mic']);
    expect(await rerun(filtered)).toEqual([]);
    writeFileSync(file('filter'), 'an updated invented tool');
    expect(await rerun(filtered)).toEqual(['words mic']);
  });

  it('notices new bytes behind the same name, size and modification time', async () => {
    const old = new Date('2026-01-02T03:04:05Z');
    const names = ['mic.wav', 'meeting.wav', 'speech', 'vad', 'seg', 'emb', 'whisper', 'sherpa'];
    for (const name of names) utimesSync(file(name), old, old);
    await runFinalPass(options());
    const replace = async (name: string) => {
      const before = statSync(file(name));
      // Some file systems move their clock only every few milliseconds.
      await new Promise((resolve) => setTimeout(resolve, 30));
      writeFileSync(file(name), 'INVENTED');
      utimesSync(file(name), old, old);
      const after = statSync(file(name));
      expect([after.size, after.mtimeMs]).toEqual([before.size, before.mtimeMs]);
      h.ran = [];
      await runFinalPass(options());
      return h.ran;
    };
    const words = ['words mic', 'words meeting'];
    expect(await replace('mic.wav')).toEqual(['words mic']);
    expect(await replace('meeting.wav')).toEqual(['words meeting', 'voices']);
    for (const name of ['speech', 'vad', 'whisper']) expect(await replace(name)).toEqual(words);
    for (const name of ['seg', 'emb', 'sherpa']) expect(await replace(name)).toEqual(['voices']);
  });

  it('notices a switch to a file of the same name and times in another folder', async () => {
    mkdirSync(file('other'));
    // A hard link shares its size and all its times, so only the path tells the two apart.
    for (const name of ['speech', 'emb', 'whisper', 'sherpa'])
      linkSync(file(name), join(file('other'), name));
    await runFinalPass(options());
    const rerun = async (extra: Partial<Options>) => {
      h.ran = [];
      await runFinalPass({ ...options(), ...extra });
      return h.ran;
    };
    const { models, tools } = options();
    const other = (name: string) => join(file('other'), name);
    const words = ['words mic', 'words meeting'];
    expect(await rerun({ models: { ...models, speechFinal: other('speech') } })).toEqual(words);
    expect(await rerun({ models: { ...models, embedding: other('emb') } })).toEqual([
      ...words,
      'voices',
    ]);
    expect(await rerun({ tools: { ...tools, whisperCli: other('whisper') } })).toEqual([
      ...words,
      'voices',
    ]);
    expect(await rerun({ tools: { ...tools, sherpaSidecar: other('sherpa') } })).toEqual([
      ...words,
      'voices',
    ]);
  });

  it('keeps stages when only the times of the audio changed', async () => {
    await runFinalPass(options());
    utimesSync(file('mic.wav'), new Date(), new Date('2026-01-02T03:04:05Z'));
    h.ran = [];
    await runFinalPass(options());
    expect(h.ran).toEqual([]);
  });

  it('redoes a stage whose saved file is damaged', async () => {
    await runFinalPass(options());
    for (const name of readdirSync(file('progress')))
      writeFileSync(join(file('progress'), name), '{"key"');
    h.ran = [];
    await runFinalPass(options());
    expect(h.ran).toEqual(ALL);
  });

  it('finishes when progress cannot be saved', async () => {
    writeFileSync(file('progress'), 'a file where the folder should be');
    await runFinalPass(options());
    expect(h.ran).toEqual(ALL);
  });
});
