import { describe, expect, it } from 'vitest';
import { checkGrid, checkPairs } from '../../eval/model-test/scorer-crosspairs.js';

describe('scorer-crosspairs input checks', () => {
  const ok = { claim: 'a', reference: 'b', evidence: 'c d' };
  it('accepts well-formed pairs and rejects bad shapes', () => {
    expect(checkPairs([ok])).toHaveLength(1);
    expect(() => checkPairs([])).toThrow(/non-empty/);
    expect(() => checkPairs({})).toThrow(/non-empty/);
    expect(() => checkPairs([{ ...ok, evidence: '' }])).toThrow(/pair 0: evidence/);
    expect(() => checkPairs([ok, { claim: 'a', reference: 'b' }])).toThrow(/pair 1: evidence/);
    expect(() => checkPairs([null])).toThrow(/pair 0: claim/);
  });
  it('rejects a grid that is invalid or would never end', () => {
    const g = { weights: [0.5, 1], tauMin: 40, tauMax: 90, step: 2 };
    expect(() => checkGrid(g)).not.toThrow();
    expect(() => checkGrid({ ...g, step: 0 })).toThrow(/--step/);
    expect(() => checkGrid({ ...g, step: -1 })).toThrow(/--step/);
    expect(() => checkGrid({ ...g, step: Number.NaN })).toThrow(/--step/);
    expect(() => checkGrid({ ...g, weights: [Number.NaN] })).toThrow(/--weights/);
    expect(() => checkGrid({ ...g, weights: [1.5] })).toThrow(/--weights/);
    expect(() => checkGrid({ ...g, tauMin: 95 })).toThrow(/above/);
    expect(() => checkGrid({ ...g, tauMax: Number.NaN })).toThrow(/--tau/);
  });
});
