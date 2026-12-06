import { describe, expect, it } from 'vitest';
import { citeShape, dumpEntry } from '../../eval/model-test/agenda-compare.js';
import type { GenFact } from '../../eval/model-test/agenda.js';

const f = {
  kind: 'decision',
  topic: 'o1',
  text: 'The team chose a battery.',
  cite: { from: 1, to: 2 },
} as GenFact;
const lines = [{ text: 'first line' }, { text: 'second line' }];

describe('stdout dump rows', () => {
  it('carry claim and span text only for invented meetings', () => {
    const synth = dumpEntry('synth-1', 'unsupported', f, lines) as Record<string, unknown>;
    expect(synth.text).toBe(f.text);
    expect(synth.span).toBe('first line | second line');
    const ami = dumpEntry('ami-ES2002a', 'unsupported', f, lines) as Record<string, unknown>;
    expect(ami.text).toBeNull();
    expect(ami.span).toBeNull();
    expect(ami.cite).toEqual({ from: 1, to: 2 });
  });
});

describe('citation shapes in stdout', () => {
  it('never echo the content of a malformed citation', () => {
    expect(citeShape('L12-L40')).toBe('"LN-LN"');
    expect(citeShape('12')).toBe('"N"');
    expect(citeShape('they said we should buy the thing')).toBe('string-other');
    expect(citeShape(null)).toBe('null');
    expect(citeShape(undefined)).toBe('missing');
    expect(citeShape([1, 2])).toBe('array');
    expect(citeShape({ a: 1 })).toBe('object');
  });
});
