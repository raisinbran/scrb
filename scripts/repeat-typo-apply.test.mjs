import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { seeded, syntheticTerms } from './research/repeat_typo_apply.mts';

const learned = (padding = []) => ({
  series: {
    A: {
      sources: ['A1'],
      targets: ['A2'],
      terms: [{ id: 'A:0', term: 'Zorbax', forms: ['zorbex', 'zor bex'] }],
    },
    B: {
      sources: ['B1'],
      targets: ['B2'],
      terms: [{ id: 'B:0', term: 'Quillon', forms: ['kwillon'] }],
    },
    C: {
      sources: ['C1'],
      targets: ['C2'],
      terms: [{ id: 'C:0', term: 'Plinth', forms: ['plinf'] }],
    },
  },
  padding,
});
const pad = (n) => Array.from({ length: n }, (_, i) => `padform${i}x`);

describe('repeat-typo apply helpers', () => {
  it('seeds a repeatable generator', () => {
    const a = seeded(7);
    const b = seeded(7);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });

  it('builds the large control from other series with no form paired to its own term', () => {
    const terms = syntheticTerms(learned(pad(1000)), 'A', 1);
    const forms = terms.flatMap((t) => t.forms.map((f) => [f.text, t.term]));
    expect(forms.length).toBeGreaterThanOrEqual(1000);
    expect(forms.find(([f]) => f === 'zorbex')).toBeUndefined(); // the target series own forms are left out
    expect(forms.find(([f]) => f === 'kwillon')?.[1]).not.toBe('Quillon');
    expect(syntheticTerms(learned(pad(1000)), 'A', 1)).toEqual(terms); // seeded, so repeatable
  });

  it('refuses a control that is too small to count', () => {
    expect(() => syntheticTerms(learned([]), 'A', 1)).toThrow('E_SYNTHETIC_UNDER_MIN');
  });
});

describe('repeat-typo apply command', () => {
  it('fixes a learned non-word form in a later meeting, with the control arms and no overwrite of words', () => {
    const s2 = mkdtempSync(join(tmpdir(), 'rta-'));
    for (const d of ['off', 'repeat', 'pass/words']) mkdirSync(join(s2, d), { recursive: true });
    const tok = (text, i) => ({
      text: ` ${text}`,
      p: 0.9,
      offsets: { from: i * 400, to: i * 400 + 300 },
    });
    const words = ['call', 'zorbex', 'again', 'now'];
    for (const m of ['A2', 'B2', 'C2'])
      writeFileSync(
        join(s2, 'off', `${m}.json`),
        JSON.stringify({
          transcription: [{ text: ` ${words.join(' ')}`, tokens: words.map(tok) }],
        }),
      );
    writeFileSync(join(s2, 'repeat', 'learned.json'), JSON.stringify(learned(pad(1000))));
    const lexicon = join(s2, 'lexicon.txt');
    writeFileSync(lexicon, ['call', 'again', 'now', 'the', 'we'].join('\n'));
    const small = spawnSync(
      'node',
      ['scripts/research/repeat_typo_apply.mts', '--s2', s2, '--lexicon', lexicon],
      {
        encoding: 'utf8',
      },
    );
    // The tiny list is refused: the matcher fails closed rather than fixing against a bad lexicon.
    expect(small.status).toBe(3);
    expect(small.stderr).toContain('E_LEXICON_INVALID');
    const big = Array.from({ length: 1200 }, (_, i) => `lexword${i}`).concat([
      'call',
      'again',
      'now',
    ]);
    writeFileSync(lexicon, big.join('\n'));
    execFileSync('node', [
      'scripts/research/repeat_typo_apply.mts',
      '--s2',
      s2,
      '--lexicon',
      lexicon,
    ]);
    const out = JSON.parse(readFileSync(join(s2, 'pass', 'rt-on', 'A2.json'), 'utf8'));
    expect(out.transcription.map((w) => w.text)).toEqual(['call', 'Zorbax', 'again', 'now']);
    const fixes = JSON.parse(readFileSync(join(s2, 'pass', 'fixes', 'rt-on-A2.json'), 'utf8'));
    expect(fixes).toMatchObject([{ start: 1, end: 2, replacement: 'Zorbax', form: 'zorbex' }]);
    // Other series' forms do not occur in this text, so their control arms fix nothing.
    expect(
      JSON.parse(readFileSync(join(s2, 'pass', 'fixes', 'rt-foreign-A2__B.json'), 'utf8')),
    ).toEqual([]);
    const timing = JSON.parse(readFileSync(join(s2, 'repeat', 'timing.json'), 'utf8'));
    expect(timing['rt-on:A2'].fixes).toBe(1);
  });
});
