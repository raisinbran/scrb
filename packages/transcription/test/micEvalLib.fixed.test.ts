import { describe, expect, it } from 'vitest';
import { scoreFixedOwner, type TruthWord } from '../scripts/micEvalLib.js';

const w = (startMs: number, who: 'owner' | 'guest', overlap = false): TruthWord => ({
  startMs,
  endMs: startMs + 400,
  who,
  overlap,
});
const truth = [w(0, 'owner'), w(500, 'owner'), w(10_000, 'guest'), w(10_500, 'guest')];

describe('fixed-owner scoring', () => {
  it('is perfect when the owner is You and the guest is another voice', () => {
    const s = scoreFixedOwner(truth, ['you', 'you', 'mic-1', 'mic-1']);
    expect(s.youIsOwner).toBe(true);
    expect(s.owner.you.words).toBe(2);
    expect(s.guest.voice.words).toBe(2);
    expect(s.guestFoundMs).toBe(800);
  });

  it('never calls "no You at all" the owner', () => {
    const s = scoreFixedOwner(truth, ['mic-1', 'mic-1', 'mic-2', 'mic-2']);
    expect(s.youIsOwner).toBe(false);
    expect(s.owner.voice.words).toBe(2);
  });

  it('counts a reversed You as errors both ways, with no guest found', () => {
    const s = scoreFixedOwner(truth, ['mic-1', 'mic-1', 'you', 'you']);
    expect(s.youIsOwner).toBe(false);
    expect(s.guest.you.words).toBe(2);
    expect(s.owner.voice.words).toBe(2);
    expect(s.guestFoundMs).toBe(0);
  });

  it('counts all-uncertain as uncertain, not as found or wrong', () => {
    const u = 'mic-unsure';
    const s = scoreFixedOwner(truth, [u, u, u, u]);
    expect(s.owner.uncertain.words).toBe(2);
    expect(s.guest.uncertain.words).toBe(2);
    expect(s.guestFoundMs).toBe(0);
    expect(s.youIsOwner).toBe(false);
  });

  it('an owner-only mix has no guest evidence to find', () => {
    const only = [w(0, 'owner'), w(500, 'owner')];
    const s = scoreFixedOwner(only, ['you', 'you']);
    expect(s.guestSpeechMs).toBe(0);
    expect(s.youIsOwner).toBe(true);
  });

  it('a guest labelled You is a wrong detection, not a found guest', () => {
    const s = scoreFixedOwner(truth, ['you', 'you', 'you', 'mic-1']);
    expect(s.guest.you.words).toBe(1);
    expect(s.guest.voice.words).toBe(1);
  });

  it('counts missing labels and ignores overlap words', () => {
    const t = [w(0, 'owner'), w(500, 'owner', true), w(10_000, 'guest')];
    const s = scoreFixedOwner(t, ['you']);
    expect(s.scored.words).toBe(1);
    expect(s.missing.words).toBe(1);
    expect(s.missing.ms).toBe(400);
  });

  it('judges short turns by fixed identity', () => {
    const t = [w(0, 'owner'), w(20_000, 'guest'), w(40_000, 'owner'), w(60_000, 'guest')];
    const s = scoreFixedOwner(t, ['you', 'mic-1', 'mic-1', 'mic-unsure']);
    expect(s.short.owner).toEqual({ n: 2, correct: 1, wrong: 1, uncertain: 0 });
    expect(s.short.guest).toEqual({ n: 2, correct: 1, wrong: 0, uncertain: 1 });
  });
});
