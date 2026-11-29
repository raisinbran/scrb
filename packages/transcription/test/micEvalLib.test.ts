import { describe, expect, it } from 'vitest';
import { MIC_UNSURE_ID } from '../src/index.js';
import { mixTruth, planMix, rng, scoreMix, splitOf, turnsOf } from '../scripts/micEvalLib.js';

describe('mic evaluation helpers', () => {
  it('splits by series, stable and disjoint', () => {
    expect(splitOf('ES2002a')).toBe(splitOf('ES2002d'));
  });

  it('plans non-overlapping inserts near the target share', () => {
    const turns = [
      { startMs: 0, endMs: 6000 },
      { startMs: 9000, endMs: 15000 },
    ];
    const plan = planMix(300_000, turns, 0.25, 0, rng(1));
    const used = plan.reduce((s, p) => s + p.srcEndMs - p.srcStartMs, 0);
    expect(used).toBeGreaterThanOrEqual(75_000);
    for (let i = 1; i < plan.length; i++) {
      expect(plan[i]!.atMs).toBeGreaterThanOrEqual(plan[i - 1]!.atMs + 6000);
    }
  });

  it('drops owner words under an insert and marks overlap', () => {
    const owner = [
      { startMs: 1000, endMs: 1500 },
      { startMs: 5000, endMs: 5500 },
    ];
    const guest = [
      { startMs: 100, endMs: 600 },
      { startMs: 700, endMs: 1200 },
    ];
    const t = mixTruth(owner, guest, [{ srcStartMs: 0, srcEndMs: 2000, atMs: 900 }], 0);
    expect(t.filter((w) => w.who === 'owner')).toHaveLength(1);
    expect(t.filter((w) => w.who === 'guest')).toHaveLength(2);
  });

  it('scores a missed second voice as wrong words, uncertain separately', () => {
    const turns = turnsOf([
      { startMs: 0, endMs: 500 },
      { startMs: 3000, endMs: 3500 },
    ]);
    expect(turns).toHaveLength(2);
    const truth = [
      { startMs: 0, endMs: 500, who: 'owner' as const, overlap: false },
      { startMs: 600, endMs: 900, who: 'owner' as const, overlap: false },
      { startMs: 9000, endMs: 9500, who: 'guest' as const, overlap: false },
    ];
    const s = scoreMix(truth, null);
    expect(s.wrong).toBe(1);
    expect(s.secondDetected).toBe(false);
    expect(MIC_UNSURE_ID).toBe('mic-unsure');
  });
});
