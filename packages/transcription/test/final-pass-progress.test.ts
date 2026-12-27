import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ ran: [] as string[], stopAt: '', loaded: 0 }));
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
    start: async () => {
      h.loaded++;
      return {
        diarizeFile: async () => {
          step('segments');
          return [
            { start: 5, end: 8, speaker: 0 },
            { start: 9, end: 12, speaker: 1 },
          ];
        },
        embedSpans: async (_wav: string, spans: unknown[]) => {
          step('voices');
          return spans.map((_, i) => (i === 0 ? [0.1, 0.7] : null));
        },
        close: async () => undefined,
        kill: () => undefined,
      };
    },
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
    h.loaded = 0;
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
  const SPEAKERS = ['segments', 'voices'];
  const ALL = ['words mic', 'words meeting', ...SPEAKERS];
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
    expect(h.ran).toEqual(['words meeting', ...SPEAKERS]);
    expect(resumed).toEqual(uninterrupted);
    expect(fractions[0]).toBe(0.5);

    h.ran = [];
    expect(await withoutTiming()).toEqual(uninterrupted);
    expect(h.ran).toEqual([]);
  });

  it('keeps who spoke when if stopped while taking voice prints', async () => {
    const uninterrupted = await withoutTiming({ ...options(), progressDir: file('other') });
    await stopAt('voices');
    const fractions: number[] = [];
    const resumed = await withoutTiming({
      ...options(),
      onProgress: ({ phase, fraction }) => {
        if (phase === 'diarizing') fractions.push(fraction);
      },
    });
    expect(h.ran).toEqual(['voices']);
    expect(resumed).toEqual(uninterrupted);
    expect(fractions).toEqual([0.8, 1]);
  });

  it('loads the speaker models once, and not at all when both results are saved', async () => {
    await runFinalPass(options());
    expect(h.loaded).toBe(1);
    await runFinalPass(options());
    expect(h.loaded).toBe(1);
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
    expect(await rerun()).toEqual(SPEAKERS);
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
    expect(await rerun()).toEqual(SPEAKERS);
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
    expect(await replace('meeting.wav')).toEqual(['words meeting', ...SPEAKERS]);
    for (const name of ['speech', 'vad', 'whisper']) expect(await replace(name)).toEqual(words);
    for (const name of ['seg', 'emb', 'sherpa']) expect(await replace(name)).toEqual(SPEAKERS);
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
      ...SPEAKERS,
    ]);
    expect(await rerun({ tools: { ...tools, whisperCli: other('whisper') } })).toEqual([
      ...words,
      ...SPEAKERS,
    ]);
    expect(await rerun({ tools: { ...tools, sherpaSidecar: other('sherpa') } })).toEqual([
      ...words,
      ...SPEAKERS,
    ]);
  });

  it('keeps stages when only the times of the audio changed', async () => {
    await runFinalPass(options());
    utimesSync(file('mic.wav'), new Date(), new Date('2026-01-02T03:04:05Z'));
    h.ran = [];
    await runFinalPass(options());
    expect(h.ran).toEqual([]);
  });

  // What a power cut or a failing disk can leave behind under the saved name.
  const damage: Record<string, (saved: Buffer) => Buffer> = {
    'is empty': () => Buffer.alloc(0),
    'holds only zeros': (saved) => Buffer.alloc(saved.length),
    'is cut short': (saved) => saved.subarray(0, saved.length >> 1),
    // One changed digit in the result: still readable, still the right key.
    'reads well but holds other values': (saved) => {
      const text = saved.toString();
      const at = text.search(/[0-9](?=[^0-9]*$)/);
      return Buffer.from(`${text.slice(0, at)}${(Number(text[at]) + 1) % 10}${text.slice(at + 1)}`);
    },
  };
  it.each(Object.keys(damage))('repeats only the stage whose saved file %s', async (kind) => {
    const uninterrupted = await withoutTiming();
    const stages = {
      'words-0.json': 'words mic',
      'words-1.json': 'words meeting',
      'meeting-segments.json': 'segments',
      'meeting-voices.json': 'voices',
    };
    expect(readdirSync(file('progress')).sort()).toEqual(Object.keys(stages).sort());
    for (const [name, stage] of Object.entries(stages)) {
      const path = join(file('progress'), name);
      const saved = readFileSync(path);
      writeFileSync(path, damage[kind]!(saved));
      h.ran = [];
      expect(await withoutTiming()).toEqual(uninterrupted);
      expect(h.ran).toEqual([stage]);
      // The repeated stage is saved again, whole.
      expect(readFileSync(path).equals(saved)).toBe(true);
    }
  });

  it('finishes when progress cannot be saved', async () => {
    writeFileSync(file('progress'), 'a file where the folder should be');
    await runFinalPass(options());
    expect(h.ran).toEqual(ALL);
  });
});
