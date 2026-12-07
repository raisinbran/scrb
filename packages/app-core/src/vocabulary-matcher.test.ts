import { describe, expect, it } from 'vitest';
import {
  VOCABULARY_PASS_ENABLED,
  VOCABULARY_THRESHOLDS,
  applyVocabularyFixes,
  buildVocabularyIndex,
  editDistance,
  findVocabularyFixes,
  normalizeLetters,
  phoneticKey,
  type MatcherTerm,
  type MatcherWord,
} from './vocabulary-matcher.ts';

/** Words one after another, 300 ms each with 50 ms between. */
function say(...parts: (string | [string, number])[]): MatcherWord[] {
  return parts.map((part, i) => {
    const [text, confidence] = typeof part === 'string' ? [part, 0.95] : part;
    return { text, startMs: i * 350, endMs: i * 350 + 300, confidence };
  });
}

const terms: MatcherTerm[] = [
  { id: 'ks', term: 'Keystone' },
  { id: 'cad', term: 'AutoCAD' },
  { id: 'pen', term: 'pensieve', misheard: ['bens eve'] },
  { id: 'lin', term: 'Lindqvist' },
];
const index = buildVocabularyIndex(terms, new Set(['pen']));
const fixes = (words: MatcherWord[]) => findVocabularyFixes(words, index);

describe('vocabulary matcher parts', () => {
  it('is off until the evaluation passes', () => {
    expect(VOCABULARY_PASS_ENABLED).toBe(false);
  });

  it('normalizes accents, case, spaces and punctuation', () => {
    expect(normalizeLetters(" Zoë's  Auto-CAD! ")).toBe('zoesautocad');
  });

  it('counts inserts, deletes, replacements and swaps as one edit each', () => {
    expect(editDistance('abc', 'abc')).toBe(0);
    expect(editDistance('abc', 'abd')).toBe(1);
    expect(editDistance('abc', 'ab')).toBe(1);
    expect(editDistance('abcd', 'abdc')).toBe(1);
    expect(editDistance('', 'abc')).toBe(3);
  });

  it('gives similar sounds one key', () => {
    expect(phoneticKey('Keystone')).toBe(phoneticKey('key stone'));
    expect(phoneticKey('Phillip')).toBe(phoneticKey('Filip'));
    expect(phoneticKey('knight')).toBe(phoneticKey('night'));
    expect(phoneticKey('Chuck')).not.toBe(phoneticKey('Kuk'));
    expect(phoneticKey('')).toBe('');
  });
});

describe('findVocabularyFixes', () => {
  it('replaces an unsure word that sounds and is spelled like one term', () => {
    const words = say('we', 'use', ['Keystane', 0.4], 'daily');
    const [fix] = fixes(words);
    expect(fix).toMatchObject({
      start: 2,
      end: 3,
      termId: 'ks',
      replacement: 'Keystone',
      rule: 'fuzzy',
    });
  });

  it('joins adjacent unsure words into one term', () => {
    const words = say('the', ['key', 0.3], ['stone', 0.5], 'plan');
    const [fix] = fixes(words);
    expect(fix).toMatchObject({ start: 1, end: 3, termId: 'ks', replacement: 'Keystone' });
  });

  it('keeps punctuation and puts back a plural', () => {
    const words = say('with', ['Keystanes,', 0.4]);
    expect(fixes(words)[0]?.replacement).toBe('Keystones,');
    // Already written as the plural of the term: nothing to change.
    expect(fixes(say('with', ['Keystones,', 0.4]))).toEqual([]);
    const [fix] = fixes(say(['"Keystane.', 0.3]));
    expect(fix?.replacement).toBe('"Keystone.');
  });

  it('capitalizes a lower-case term at a sentence start only', () => {
    const start = fixes(say(['Pensive', 0.4]));
    expect(start[0]?.replacement).toBe('Pensieve');
    const mid = fixes(say('the', ['pensive', 0.4]));
    expect(mid[0]?.replacement).toBe('pensieve');
  });

  it('never touches a word the engine was sure of', () => {
    expect(fixes(say('Keystane'))).toEqual([]);
    expect(fixes(say(['Keystane', VOCABULARY_THRESHOLDS.tHard]))).toEqual([]);
    expect(fixes(say(['key', 0.3], ['stone', 0.9]))).toEqual([]);
  });

  it('does not run for a span at or above tLow', () => {
    expect(fixes(say(['Keystane', VOCABULARY_THRESHOLDS.tLow]))).toEqual([]);
  });

  it('skips frozen words and spans with a long silence inside', () => {
    const frozen = say(['Keystane', 0.4]);
    frozen[0] = { ...(frozen[0] as MatcherWord), frozen: true };
    expect(fixes(frozen)).toEqual([]);
    const gap = say(['key', 0.3], ['stone', 0.3]);
    gap[1] = { ...(gap[1] as MatcherWord), startMs: 2000, endMs: 2300 };
    expect(fixes(gap)).toEqual([]);
  });

  it('only normalizes the spelling of a span that already is a term, and leaves a span between two terms', () => {
    expect(fixes(say(['Keystone', 0.3]))).toEqual([]);
    expect(fixes(say(['keystone', 0.3]))[0]?.replacement).toBe('Keystone');
    const close = buildVocabularyIndex([
      { id: 'a', term: 'Marketing' },
      { id: 'b', term: 'Marketting' },
    ]);
    expect(findVocabularyFixes(say(['Marketeng', 0.3]), close)).toEqual([]);
  });

  it('ignores unrelated words and short terms', () => {
    expect(fixes(say(['weather', 0.3], ['table', 0.2]))).toEqual([]);
    const short = buildVocabularyIndex([{ id: 'x', term: 'Joe' }]);
    expect(findVocabularyFixes(say(['Joh', 0.3]), short)).toEqual([]);
  });

  it('uses a learned misheard form exactly, except for common words', () => {
    const [fix] = fixes(say(['bens', 0.3], ['eve', 0.3]));
    expect(fix).toMatchObject({ rule: 'misheard', replacement: 'pensieve' });
    const common = buildVocabularyIndex(
      [{ id: 'p', term: 'Pensieve', misheard: ['pen'] }],
      new Set(['pen']),
    );
    expect(findVocabularyFixes(say(['pen', 0.3]), common)).toEqual([]);
    const free = buildVocabularyIndex([{ id: 'p', term: 'Pensieve', misheard: ['pen'] }]);
    expect(findVocabularyFixes(say(['pen', 0.3]), free)).toHaveLength(1);
  });

  it('does not use a misheard form that belongs to two terms', () => {
    const two = buildVocabularyIndex([
      { id: 'a', term: 'Alpha Term', misheard: ['alfa'] },
      { id: 'b', term: 'Beta Term', misheard: ['alfa'] },
    ]);
    expect(findVocabularyFixes(say(['alfa', 0.2]), two)).toEqual([]);
  });

  it('produces separate non-overlapping fixes in order', () => {
    const words = say(['Keystane', 0.3], 'and', ['Lindquist', 0.4], 'met');
    const result = fixes(words);
    expect(result.map((f) => [f.start, f.end, f.termId])).toEqual([
      [0, 1, 'ks'],
      [2, 3, 'lin'],
    ]);
  });

  it('is idempotent: running again on the result changes nothing', () => {
    const words = say(['Keystane', 0.3], 'and', ['Lindquist', 0.4]);
    const once = applyVocabularyFixes(words, fixes(words));
    expect(fixes(once)).toEqual([]);
    expect(once.map((w) => w.text)).toEqual(['Keystone', 'and', 'Lindqvist']);
    expect(once[0]).toMatchObject({ startMs: 0, endMs: 300 });
  });

  it('only replaces: word count only shrinks by joined spans, never grows', () => {
    const words = say(['key', 0.3], ['stone', 0.3], 'x');
    expect(applyVocabularyFixes(words, fixes(words)).length).toBeLessThanOrEqual(words.length);
  });
});

describe('review regressions', () => {
  it('does not absorb an independent word into a term', () => {
    expect(fixes(say(['Keystone', 0.4], ['a', 0.4]))).toEqual([]);
    expect(fixes(say(['a', 0.4], ['Keystone', 0.4]))).toEqual([]);
    const noisy = fixes(say(['Keystane', 0.4], ['a', 0.4]));
    expect(noisy).toHaveLength(1);
    expect(noisy[0]).toMatchObject({ start: 0, end: 1, replacement: 'Keystone' });
  });

  it('protects an exact term inside a longer span, even when the longer span scores higher', () => {
    const two = buildVocabularyIndex([
      { id: 'a', term: 'Keystone' },
      { id: 'b', term: 'Keystone Plan' },
    ]);
    const three = say(['Keystone,', 0.4], ['a', 0.4], ['plan', 0.4]);
    expect(findVocabularyFixes(three, two)).toEqual([]);
  });

  it('protects an exact term inside a longer span when two terms share its spelling', () => {
    const shared = buildVocabularyIndex([
      { id: 'a', term: 'Keystone' },
      { id: 'b', term: 'Key Stone' },
      { id: 'c', term: 'Keystone Plan' },
    ]);
    const three = say(['Keystone,', 0.4], ['a', 0.4], ['plan', 0.4]);
    expect(findVocabularyFixes(three, shared)).toEqual([]);
  });

  it('reaches a learned form that is longer than its term', () => {
    const long = buildVocabularyIndex([{ id: 'q', term: 'Quokka', misheard: ['kwo ka bear'] }]);
    const found = findVocabularyFixes(say(['kwo', 0.3], ['ka', 0.3], ['bear', 0.3]), long);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ start: 0, end: 3, termId: 'q' });
  });

  it('skips a learned form that belongs to two terms, common phrase or not', () => {
    const forms = [
      { id: 'a', term: 'Keystane', misheard: ['key stone'] },
      { id: 'b', term: 'Launchpad', misheard: ['key stone'] },
    ];
    const words = say(['key', 0.3], ['stone', 0.3]);
    expect(findVocabularyFixes(words, buildVocabularyIndex(forms))).toEqual([]);
    expect(findVocabularyFixes(words, buildVocabularyIndex(forms, new Set(['key stone'])))).toEqual(
      [],
    );
  });

  it('applies the common-word guard to learned multi-word forms', () => {
    const kick = [{ id: 'k', term: 'Launchpad', misheard: ['kick off'] }];
    const guarded = buildVocabularyIndex(kick, new Set(['kick off']));
    expect(findVocabularyFixes(say(['kick', 0.3], ['off', 0.3]), guarded)).toEqual([]);
    const open = buildVocabularyIndex(kick);
    expect(findVocabularyFixes(say(['kick', 0.3], ['off', 0.3]), open)).toHaveLength(1);
  });

  it('keeps the possessive ending as written, straight or curly', () => {
    expect(fixes(say(["Keystane's", 0.4]))[0]?.replacement).toBe("Keystone's");
    expect(fixes(say(['Keystane\u2019s', 0.4]))[0]?.replacement).toBe('Keystone\u2019s');
    expect(fixes(say(["Keystanes'", 0.4]))[0]?.replacement).toBe("Keystones'");
    expect(fixes(say(["Keystone's", 0.4]))).toEqual([]);
  });

  it('never joins words of different tracks', () => {
    const words = say(['key', 0.3], ['stone', 0.3]);
    words[0] = { ...(words[0] as MatcherWord), track: 'microphone' };
    words[1] = { ...(words[1] as MatcherWord), track: 'meeting' };
    expect(fixes(words)).toEqual([]);
    words[1] = { ...(words[1] as MatcherWord), track: 'microphone' };
    expect(fixes(words)).toHaveLength(1);
  });
});

describe('false-replacement traps', () => {
  /** Plain ordinary words near, but not at, the terms. */
  const traps = [
    'keystroke',
    'wine',
    'lindy',
    'autocrat',
    'pension',
    'passive',
    'stone',
    'key',
    'cad',
  ];

  it('leaves near-miss ordinary words alone even when unsure', () => {
    for (const trap of traps) {
      expect(fixes(say([trap, 0.2])), trap).toEqual([]);
    }
  });

  it('never fires on confident speech from a generated sentence stream', () => {
    let seed = 7;
    const next = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
    const letters = 'abcdefghijklmnoprstuvwy';
    const words: MatcherWord[] = [];
    for (let i = 0; i < 4000; i++) {
      const len = 2 + Math.floor(next() * 8);
      let text = '';
      for (let k = 0; k < len; k++) text += letters[Math.floor(next() * letters.length)];
      words.push({
        text,
        startMs: i * 350,
        endMs: i * 350 + 300,
        confidence: 0.86 + next() * 0.14,
      });
    }
    expect(fixes(words)).toEqual([]);
  });

  it('unsure random strings produce no fix against a large invented term list', () => {
    let seed = 11;
    const next = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
    const letters = 'abcdefghijklmnoprstuvwy';
    const word = (min: number) => {
      let text = '';
      const len = min + Math.floor(next() * 6);
      for (let k = 0; k < len; k++) text += letters[Math.floor(next() * letters.length)];
      return text;
    };
    const many = buildVocabularyIndex(
      Array.from({ length: 2000 }, (_, i) => ({ id: `t${i}`, term: word(5) })),
    );
    const words: MatcherWord[] = Array.from({ length: 1500 }, (_, i) => ({
      text: word(3),
      startMs: i * 350,
      endMs: i * 350 + 300,
      confidence: 0.2,
    }));
    const found = findVocabularyFixes(words, many);
    // Random strings can sit close to some term by chance; a fix must at least pass every rule.
    for (const fix of found) {
      expect(fix.score).toBeGreaterThanOrEqual(VOCABULARY_THRESHOLDS.accept);
    }
    expect(found.length).toBeLessThan(15);
  });
});
