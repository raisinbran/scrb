import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  paddingTerms,
  phraseGuard,
  seeded,
  syntheticControl,
} from './research/repeat_typo_apply.mts';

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

  it('builds the large control from real forms of other series, never paired with their own term', () => {
    const { rounds, realMappings } = syntheticControl(learned(pad(1000)), 'A', 1, new Set(), 4);
    const pairs = rounds.flatMap((r) => r.flatMap((t) => t.forms.map((f) => [f.text, t.term])));
    expect(realMappings).toBe(pairs.length);
    // B's one form and C's one form can each pair only with the other's term: 2 real mappings in all.
    expect(pairs.sort()).toEqual([
      ['kwillon', 'Plinth'],
      ['plinf', 'Quillon'],
    ]);
    expect(pairs.find(([f]) => f.startsWith('padform'))).toBeUndefined(); // padding never counts
    expect(pairs.find(([f]) => f === 'zorbex')).toBeUndefined(); // the target series' own forms
    expect(syntheticControl(learned(), 'A', 1, new Set(), 4)).toEqual({ rounds, realMappings });
  });

  it('gives each form one term per round, so no round holds a conflicting form', () => {
    const many = learned();
    many.series.D = {
      sources: ['D1'],
      targets: ['D2'],
      terms: [{ id: 'D:0', term: 'Vexil', forms: ['vexle'] }],
    };
    const { rounds, realMappings } = syntheticControl(many, 'A', 3, new Set(), 1000);
    expect(realMappings).toBe(6); // three forms, each with the two other-series terms
    for (const round of rounds) {
      const forms = round.flatMap((t) => t.forms.map((f) => f.text));
      expect(new Set(forms).size).toBe(forms.length);
    }
  });

  it('counts mappings after the target exclusions and returns a shortfall for one series', () => {
    const dropped = syntheticControl(learned(), 'A', 1, new Set(['plinth']), 1000);
    expect(dropped.realMappings).toBe(1); // with Plinth excluded, only plinf -> Quillon remains
    const one = { series: { A: learned().series.A }, padding: pad(1000) };
    expect(syntheticControl(one, 'A', 1)).toEqual({ rounds: [], realMappings: 0 });
  });

  it('counts every real mismatch of the other series, paired with any term', () => {
    const wide = learned();
    wide.series.B.mismatches = ['of the', 'plinf', 'in a'];
    const { rounds, realMappings } = syntheticControl(wide, 'A', 1, new Set(), 4);
    const pairs = rounds.flatMap((r) => r.flatMap((t) => t.forms.map((f) => [f.text, t.term])));
    // 'plinf' is already a named form of B, so it stays tied to B's term; the two new forms are free.
    expect(pairs.filter(([f]) => f === 'plinf').every(([, term]) => term !== 'Plinth')).toBe(true);
    expect(pairs.filter(([f]) => f === 'of the').length).toBeGreaterThan(0);
    expect(realMappings).toBeGreaterThanOrEqual(4);
    expect(pairs.find(([f]) => f.startsWith('padform'))).toBeUndefined();
  });

  it('counts mismatches of a series that has no named-term form, and never scores it as a target', () => {
    const wide = { ...learned(), mismatchOnly: { Z: ['on a', 'plinf'] } };
    const { rounds, realMappings } = syntheticControl(wide, 'A', 1, new Set(), 4);
    const forms = rounds.flatMap((r) => r.flatMap((t) => t.forms.map((f) => f.text)));
    expect(forms).toContain('on a');
    expect(realMappings).toBeGreaterThanOrEqual(4);
    // Its own series is skipped, like any other.
    const own = syntheticControl(wide, 'Z', 1, new Set(), 4);
    expect(own.rounds.flatMap((r) => r.flatMap((t) => t.forms.map((f) => f.text)))).not.toContain(
      'on a',
    );
  });

  it('keeps padding as its own arm', () => {
    const terms = paddingTerms(learned(pad(5)), 'A', 1);
    expect(terms.flatMap((t) => t.forms.map((f) => f.text)).sort()).toEqual(pad(5).sort());
    expect(terms.every((t) => t.term !== 'Zorbax')).toBe(true);
  });

  it('reads the everyday-phrase list and refuses an empty one', () => {
    const isPhrase = phraseGuard('thank you\r\nsee you later\nsingle\n');
    expect(isPhrase?.(['Thank', 'you'])).toBe(true);
    expect(isPhrase?.(['see', 'you'])).toBe(false);
    expect(phraseGuard('single\n\n')).toBeNull();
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
    const phrases = join(s2, 'phrases.txt');
    writeFileSync(lexicon, ['call', 'again', 'now', 'the', 'we'].join('\n'));
    writeFileSync(phrases, 'thank you\n');
    const cmd = ['scripts/research/repeat_typo_apply.mts', '--s2', s2, '--lexicon', lexicon];
    const small = spawnSync('node', [...cmd, '--phrases', phrases], { encoding: 'utf8' });
    // The tiny list is refused: the matcher fails closed rather than fixing against a bad lexicon.
    expect(small.status).toBe(3);
    expect(small.stderr).toContain('E_LEXICON_INVALID');
    const big = Array.from({ length: 1200 }, (_, i) => `lexword${i}`).concat([
      'call',
      'again',
      'now',
    ]);
    writeFileSync(lexicon, big.join('\n'));
    // No multiword phrase: the guard is incomplete, so nothing runs.
    writeFileSync(phrases, 'single\n');
    const noPhrases = spawnSync('node', [...cmd, '--phrases', phrases], { encoding: 'utf8' });
    expect(noPhrases.status).toBe(3);
    expect(noPhrases.stderr).toContain('E_PHRASES_INVALID');
    writeFileSync(phrases, 'thank you\nsee you later\n');
    execFileSync('node', [...cmd, '--phrases', phrases]);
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
    // The guard inputs and the real size of the large control are recorded for the scorer.
    expect(timing.meta.phrases).toBe(2);
    expect(timing.meta.lexiconSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(timing.meta.synthetic.A2).toEqual({ rounds: 1, realMappings: 2 });
    expect(timing['rt-pad:A2'].forms).toBe(1000);
  });
});
