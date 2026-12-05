import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/whisper.js', () => ({
  transcribeWholeFile: async (_tools: unknown, wav: string) =>
    Array.from({ length: 140 }, (_, i) => ({
      text: `${wav}-w${i}`,
      startMs: i * 500,
      endMs: i * 500 + 400,
      confidence: 1,
    })),
}));
vi.mock('../src/echoEnvelope.js', async (original) => ({
  ...(await original<object>()),
  readWavEnvelope: async () => null,
}));
vi.mock('../src/sherpa.js', () => ({
  SherpaWorker: {
    start: async () => ({
      diarizeFile: async (_p: string, _t: number, onProgress?: (f: number) => void) => {
        onProgress?.(0.5);
        onProgress?.(1);
        return [
          { start: 0, end: 35, speaker: 0 },
          { start: 36, end: 70, speaker: 1 },
        ];
      },
      embedSpans: async (
        _p: string,
        spans: { start: number; end: number }[],
        onProgress?: (f: number) => void,
      ) => {
        onProgress?.(0.5);
        onProgress?.(1);
        return spans.map((s) => (s.start >= 36 ? [0, 1] : [1, 0]));
      },
      close: async () => undefined,
      kill: () => undefined,
    }),
  },
}));

import { runFinalPass } from '../src/finalPass.js';

describe('runFinalPass speaker progress', () => {
  it('reports steady progress through every track of speaker work, ending at the full phase', async () => {
    const reports: { phase: string; fraction: number }[] = [];
    await runFinalPass({
      tools: {} as never,
      models: { speechFinal: 'a', vad: 'b', segmentation: 'c', embedding: 'd' } as never,
      tracks: [
        { kind: 'meeting' as const, source: { wavPath: 'meeting.wav' } },
        { kind: 'mic' as const, source: { wavPath: 'mic.wav' } },
      ],
      workDir: '/tmp/scrb-progress-test-' + Math.random(),
      micSeparation: true,
      onProgress: (p) => reports.push(p),
    });
    const speaker = reports.filter((r) => r.phase === 'diarizing').map((r) => r.fraction);
    expect(speaker.length).toBeGreaterThan(4);
    expect(speaker).toEqual([...speaker].sort((a, b) => a - b));
    // The meeting track fills the first half; the mic track fills the second half.
    expect(speaker.some((f) => f > 0.4 && f < 0.5)).toBe(true);
    expect(speaker.some((f) => f > 0.9)).toBe(true);
    expect(Math.max(...speaker)).toBeLessThanOrEqual(1);
  });
});
