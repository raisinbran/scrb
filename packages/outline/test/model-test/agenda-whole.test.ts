import { describe, expect, it } from 'vitest';
import { parseWhole, promptWhole } from '../../eval/model-test/agenda-whole.js';

describe('parseWhole', () => {
  const good = {
    kind: 'decision',
    lines: 'L3-L5',
    claim: 'The team chose a simple battery for the remote.',
  };
  it('keeps valid claims and drops bad kinds, ranges and duplicates', () => {
    const r = parseWhole(
      {
        claims: [
          good,
          { ...good },
          { ...good, kind: 'info', claim: 'The team chose a different battery for it.' },
          { ...good, lines: 'L9-L99', claim: 'The team chose rubber for the buttons here.' },
          { ...good, lines: 'nonsense', claim: 'The team chose wood for the case material.' },
          {
            ...good,
            lines: 'L7',
            kind: 'Action',
            claim: 'Sam will send the minutes to everyone today.',
          },
        ],
      },
      20,
    );
    expect(r.claims.map((c) => c.lines)).toEqual(['L3-L5', 'L7']);
    expect(r.dropped).toBe(4);
  });
  it('tolerates a wrong reply shape', () => {
    expect(parseWhole({ claims: 'x' }, 5)).toEqual({ claims: [], dropped: 0 });
    expect(parseWhole(null, 5)).toEqual({ claims: [], dropped: 0 });
  });
  it('puts the transcript in the prompt', () => {
    expect(promptWhole('L1 A: hi')).toContain('L1 A: hi');
  });
});
