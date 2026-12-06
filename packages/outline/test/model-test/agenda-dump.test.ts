import { describe, expect, it } from 'vitest';
import { dumpEntry } from '../../eval/model-test/agenda-compare.js';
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
