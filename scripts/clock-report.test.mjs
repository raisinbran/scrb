import { describe, expect, it } from 'vitest';
import { judgeLostAudio, markedSpansFromLog } from './long-run/guards.mjs';
import { clockLines, clockStats, healthLines, healthStats } from './long-run/clock-report.mjs';

const RATE = 48000;
/** n chunks of 240128 frames whose host start advances by the frames minus ppm. */
function log(n, { ppm = 0, drop = () => 0, evidence = true } = {}) {
  const lines = [];
  let host = 1e12;
  let dropped = 0;
  for (let i = 0; i < n; i += 1) {
    const before = dropped;
    dropped += drop(i);
    const base = {
      file: `${i}.opus`,
      seq: i,
      startNs: i,
      endNs: i,
      frames: 240128,
      rate: RATE,
      openReason: i ? 'rollover' : 'start',
      closeReason: 'rollover',
    };
    lines.push(
      JSON.stringify(
        evidence
          ? {
              ...base,
              hostStartNs: host,
              devFrames: 240128,
              droppedBefore: before,
              droppedAfter: dropped,
            }
          : base,
      ),
    );
    host += (240128 / RATE) * 1e9 * (1 + ppm / 1e6);
  }
  return lines.join('\n');
}

describe('clock report', () => {
  it('reads a clean run as zero ppm and no drops', () => {
    const stats = clockStats(log(100));
    expect(stats.pairs).toBe(99);
    expect(stats.droppedFrames).toBe(0);
    expect(Math.abs(stats.ppm)).toBeLessThan(0.01);
  });

  it('recovers a host clock running 5 ppm slow as -5 ppm and a frame shortfall', () => {
    const stats = clockStats(log(200, { ppm: 5 }));
    expect(stats.ppm).toBeCloseTo(-5, 1);
    expect(stats.differenceFrames).toBeLessThan(0);
  });

  it('counts dropped frames separately from the clock', () => {
    const stats = clockStats(log(50, { drop: (i) => (i === 10 ? 512 : 0) }));
    expect(stats.droppedFrames).toBe(512);
    expect(stats.droppedInPairs).toBe(512);
  });

  it('skips old chunks without evidence and says so', () => {
    const stats = clockStats(log(5, { evidence: false }));
    expect(stats.chunksWithEvidence).toBe(0);
    expect(stats.ppm).toBeNull();
    expect(clockLines('meeting', stats)[0]).toContain('no clock evidence in 5 chunks');
  });

  it('ignores torn lines and non-rollover openings', () => {
    const text = `${log(3)}\n{"torn":\n`;
    expect(clockStats(text).chunksWithEvidence).toBe(3);
  });

  it('totals health events', () => {
    const stats = healthStats(
      '{"event":"health"}\n{"event":"framesDropped","frames":512,"total":512}\n{"event":"health"}\nnot json\n',
    );
    expect(stats).toEqual({ events: 2, droppedFrames: 512, droppedEvents: 1, ringsWired: null });
    expect(healthLines(stats)[0]).toContain('512 frames dropped');
  });

  it('reports whether the capture buffers were locked in memory for the whole run', () => {
    const line = (...wired) =>
      healthLines(healthStats(wired.map((w) => JSON.stringify({ event: 'health', ringsWired: w })).join('\n')))[0];
    expect(line(undefined)).toContain('locked in memory: not reported');
    expect(line(true, true)).toContain('locked in memory: yes');
    expect(line(true, false, true)).toContain('locked in memory: NO');
  });

  const row = (extra) =>
    JSON.stringify({
      seq: 0, startNs: 0, endNs: 0, frames: 240128, rate: RATE, openReason: 'rollover', closeReason: 'rollover',
      hostStartNs: 1e12, devFrames: 240128, droppedBefore: 0, droppedAfter: 0, ...extra,
    });

  it('reports device-clock skips, marked chunks and host-only steps separately', () => {
    const text = [
      row({ sampleStart: 0, sampleEnd: 240128, sampleSkips: 0, skippedFrames: 0, hostStepMaxNs: 100 }),
      row({ seq: 1, sampleStart: 240640, sampleEnd: 480768, missingCause: 'deviceSkip', missingBeforeMs: 10.64, missingFrames: 512, hostStepMaxNs: 100 }),
      row({ seq: 2, sampleStart: 480768, sampleEnd: 720896, sampleSkips: 1, skippedFrames: 32, hostStepMaxNs: 50 }),
      row({ seq: 3, sampleStart: 720896, sampleEnd: 961024, sampleSkips: 0, hostStepMaxNs: 10.666e6 }),
    ].join('\n');
    const stats = clockStats(text);
    expect(stats).toMatchObject({ sampleChunks: 4, markedSkips: 1, markedFrames: 512, sampleSkips: 1, skippedFrames: 32, hostOnlyChunks: 1 });
    expect(clockLines('meeting', stats).join('\n')).toContain('1 chunks marked as device skips (512 frames)');
  });

  it('says so when the chunks have no device sample clock', () => {
    expect(clockLines('mic', clockStats(log(3))).join('\n')).toContain('no device sample clock');
  });

  it('a marked 10.64 ms skip is matched by the verifier but still fails the 10 ms limit', () => {
    const chunks = [
      { seq: 0, startNs: 0, endNs: 6e9 },
      { seq: 1, startNs: 6e9 + 10.64e6, endNs: 11e9 },
    ];
    const logText = [
      row({ startNs: 0, endNs: 6e9 }),
      row({ seq: 1, startNs: 6e9 + 10.64e6, endNs: 11e9, missingCause: 'deviceSkip', missingBeforeMs: 10.64 }),
    ].join('\n');
    const marked = markedSpansFromLog(logText);
    expect(marked).toEqual([{ startNs: 6e9, endNs: 6e9 + 10.64e6 }]);
    const verdict = judgeLostAudio({ chunks, timelineEndNs: 11e9, marked, frames: { status: 'ok', detail: '' } });
    expect(verdict.unmarked).toBe(0);
    expect(verdict.markedOver).toBe(1);
    expect(verdict.status).toBe('FAIL');
  });
});
