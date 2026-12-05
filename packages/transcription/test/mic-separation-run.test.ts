import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ mode: 'ok' as 'ok' | 'single' | 'error' | 'hang', killed: 0 }));

vi.mock('../src/whisper.js', () => ({
  transcribeWholeFile: async () =>
    Array.from({ length: 140 }, (_, i) => ({
      text: `w${i}`,
      startMs: i * 500,
      endMs: i * 500 + 400,
      confidence: 1,
    })),
}));
vi.mock('../src/sherpa.js', () => ({
  SherpaWorker: {
    start: async (_t: unknown, _m: unknown, _n: unknown, signal?: AbortSignal) => ({
      diarizeFile: async () => {
        if (state.mode === 'error') throw new Error('boom');
        if (state.mode === 'hang')
          await new Promise((_, rej) =>
            signal?.addEventListener('abort', () => rej(new Error('aborted'))),
          );
        if (state.mode === 'single') return [{ start: 0, end: 70, speaker: 0 }];
        return [
          { start: 0, end: 35, speaker: 0 },
          { start: 36, end: 40, speaker: 1 },
          { start: 41, end: 70, speaker: 1 },
        ];
      },
      embedSpans: async (_p: string, spans: { start: number; end: number }[]) =>
        spans.map((s) => (s.start >= 36 ? [0, 1] : [1, 0])),
      close: async () => undefined,
      kill: () => {
        state.killed++;
      },
    }),
  },
}));

import { runFinalPass } from '../src/finalPass.js';

const base = (extra: object = {}) => ({
  tools: {} as never,
  models: { speechFinal: 'a', vad: 'b', segmentation: 'c', embedding: 'd' } as never,
  tracks: [{ kind: 'mic' as const, source: { wavPath: 'mic.wav' } }],
  workDir: '/tmp/scrb-mic-test-' + Math.random(),
  ...extra,
});
const ids = async (extra: object) =>
  (await runFinalPass(base(extra))).words.map((w) => w.speakerId);

beforeEach(() => {
  state.mode = 'ok';
  state.killed = 0;
});

describe('runFinalPass mic separation', () => {
  it('flag on with a two-voice recording adds the extra mic voice', async () => {
    const off = await runFinalPass(base());
    expect(off.speakers.map((s) => s.id)).toEqual(['you']);
    state.mode = 'ok';
    const on = await runFinalPass(base({ micSeparation: true }));
    expect(on.speakers.map((s) => s.id)).toContain('mic-1');
  });
  it('flag on with a single voice is identical to flag off', async () => {
    state.mode = 'single';
    const off = await runFinalPass(base());
    const on = await runFinalPass(base({ micSeparation: true }));
    expect(JSON.stringify({ ...on, timing: 0 })).toBe(JSON.stringify({ ...off, timing: 0 }));
  });
  it('default (flag off) never starts the mic stage', async () => {
    state.mode = 'error';
    expect(new Set(await ids({}))).toEqual(new Set(['you']));
  });
  it('an error falls back to all You', async () => {
    state.mode = 'error';
    const t = await runFinalPass(base({ micSeparation: true }));
    expect(new Set(t.words.map((w) => w.speakerId))).toEqual(new Set(['you']));
    expect(state.killed).toBe(1);
  });
  it('skips separation when mic voices carry edits', async () => {
    expect(new Set(await ids({ micSeparation: true, micEdited: true }))).toEqual(new Set(['you']));
  });
  it('a caller abort propagates and is not a fallback', async () => {
    state.mode = 'hang';
    const ac = new AbortController();
    const p = runFinalPass(base({ micSeparation: true, signal: ac.signal }));
    setTimeout(() => ac.abort(), 20);
    await expect(p).rejects.toThrow();
  });
  it('a timeout falls back to all You', async () => {
    state.mode = 'hang';
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const p = runFinalPass(base({ micSeparation: true }));
    // Advance until the run settles: the budget timer is only armed after real file work, which on
    // a slow runner can take more event-loop turns than any fixed count.
    let settled = false;
    void p.then(
      () => (settled = true),
      () => (settled = true),
    );
    for (let i = 0; i < 100_000 && !settled; i++) {
      await new Promise((r) => setImmediate(r));
      await vi.advanceTimersByTimeAsync(2000);
    }
    const t = await p;
    vi.useRealTimers();
    expect(new Set(t.words.map((w) => w.speakerId))).toEqual(new Set(['you']));
  });
});
