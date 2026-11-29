import { describe, expect, it } from 'vitest';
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
    expect(stats).toEqual({ events: 2, droppedFrames: 512, droppedEvents: 1 });
    expect(healthLines(stats)[0]).toContain('512 frames dropped');
  });
});
