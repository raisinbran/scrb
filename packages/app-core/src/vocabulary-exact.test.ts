import { describe, expect, it } from 'vitest';
import {
  EXACT_FORM_LIMITS,
  REPEAT_TYPO_FIX_ENABLED,
  applyExactFixes,
  buildExactIndex,
  createLexiconGuard,
  findExactFixes,
  normalizeForm,
  normalizeToken,
  occurrenceKey,
  type ExactWord,
  type LearnedTerm,
} from './vocabulary-exact.ts';

/** Invented words one after another, 300 ms each with 50 ms between. */
function say(text: string, track?: string): ExactWord[] {
  return text.split(' ').map((w, i) => ({
    text: w,
    startMs: i * 350,
    endMs: i * 350 + 300,
    ...(track ? { track } : {}),
  }));
}

const lexicon = createLexiconGuard(
  [
    'the',
    'we',
    'met',
    'with',
    'there',
    'pen',
    'new',
    'york',
    'times',
    'a',
    'about',
    'cafe',
    'plan',
    'today',
    'use',
    'key',
    'stone',
    'say',
    'is',
    'good',
  ],
  { minWords: 1 },
);

const term = (
  id: string,
  spelling: string,
  forms: LearnedTerm['forms'],
  enabled = true,
): LearnedTerm => ({
  id,
  term: spelling,
  enabled,
  forms,
});
const ids = (r: { fixes: { termId: string }[] }) => r.fixes.map((f) => f.termId);

describe('exact-form matcher', () => {
  it('is off', () => expect(REPEAT_TYPO_FIX_ENABLED).toBe(false));

  it('fixes a form that is not a real word, with no confidence gate', () => {
    const index = buildExactIndex([term('z', 'Zorbax', [{ text: 'zorbex' }])], lexicon);
    const words = say('we met with Zorbex, today');
    const r = findExactFixes(words, index);
    expect(r.fixes).toHaveLength(1);
    expect(r.fixes[0]).toMatchObject({ start: 3, end: 4, replacement: 'Zorbax', form: 'zorbex' });
    expect(r.suggestions).toEqual([]);
    expect(applyExactFixes(words, r.fixes).map((w) => w.text)).toEqual([
      'we',
      'met',
      'with',
      'Zorbax,',
      'today',
    ]);
  });

  it('keeps accents, inner punctuation and apostrophes literal', () => {
    expect(normalizeToken('“Café,')).toBe('café');
    expect(normalizeToken('O’Neil.')).toBe("o'neil");
    expect(normalizeForm('U.S.A  Today')).toEqual(['u.s.a', 'today']);
    const index = buildExactIndex(
      [term('u', 'USA', [{ text: 'u.s.a' }]), term('c', 'Kafe', [{ text: 'café' }])],
      lexicon,
    );
    // "usa" is not the learned "u.s.a", and "cafe" is not the learned "café".
    expect(findExactFixes(say('we say usa and cafe'), index).fixes).toEqual([]);
    // A dotted abbreviation is never auto-replaced; the accented form still is.
    expect(ids(findExactFixes(say('we say u.s.a and café'), index))).toEqual(['c']);
  });

  it('sends a real-word form to suggestions, never an automatic fix', () => {
    const index = buildExactIndex([term('p', 'Penn', [{ text: 'pen' }])], lexicon);
    const r = findExactFixes(say('we met with pen today'), index);
    expect(r.fixes).toEqual([]);
    expect(r.suggestions).toMatchObject([{ termId: 'p', reason: 'real-word' }]);
  });

  it('sends a mixed form to suggestions and tests rare legitimate words as real', () => {
    const mixed = buildExactIndex([term('s', 'Skystone', [{ text: 'key stonee' }])], lexicon);
    expect(findExactFixes(say('we say key stonee'), mixed).suggestions[0]?.reason).toBe('mixed');
    const rare = createLexiconGuard(['quokka', 'syzygy'], { minWords: 1 });
    const idx = buildExactIndex([term('q', 'Quokka Inc', [{ text: 'quokkas' }])], rare);
    // A plural of a listed word is a word.
    expect(findExactFixes(say('we saw quokkas'), idx).suggestions[0]?.reason).toBe('real-word');
  });

  it('fails closed without a lexicon, even with an opt-in', () => {
    const index = buildExactIndex([term('z', 'Zorbax', [{ text: 'zorbex', optIn: true }])], null);
    const r = findExactFixes(say('we met Zorbex'), index);
    expect(r.fixes).toEqual([]);
    expect(r.suggestions[0]?.reason).toBe('no-lexicon');
  });

  it('lets an opt-in override only the lexical rule', () => {
    const forms = [{ text: 'pen', optIn: true }];
    const ok = buildExactIndex([term('p', 'Penn', forms)], lexicon);
    expect(ids(findExactFixes(say('we met with pen'), ok))).toEqual(['p']);
    // Conflict: a second term learned the same form.
    const conflict = buildExactIndex(
      [term('p', 'Penn', forms), term('q', 'Pen & Co', [{ text: 'pen' }])],
      lexicon,
    );
    expect(findExactFixes(say('we met with pen'), conflict)).toEqual({
      fixes: [],
      suggestions: [],
    });
    expect(conflict.blocked.get('pen')).toBe('ambiguous-form');
    // Overlap with another form.
    const over = buildExactIndex(
      [term('p', 'Penn', forms), term('x', 'Pen Pals', [{ text: 'pen pal' }])],
      lexicon,
    );
    const r = findExactFixes(say('we met pen pal'), over);
    expect(r.fixes).toEqual([]);
    expect(r.suggestions.map((s) => s.reason)).toEqual(['overlap', 'mixed']);
    // Explicit rejection of this occurrence.
    const idx = buildExactIndex([term('p', 'Penn', forms)], lexicon);
    const words = say('we met with pen');
    const rej = [occurrenceKey(undefined, 'pen', words[3]!.startMs)];
    expect(findExactFixes(words, idx, rej)).toEqual({ fixes: [], suggestions: [] });
    // Manual edit.
    const frozen = say('we met with pen').map((w, i) => (i === 3 ? { ...w, frozen: true } : w));
    expect(findExactFixes(frozen, idx).fixes).toEqual([]);
  });

  it('fixes neither of two overlapping forms that are not real words', () => {
    const index = buildExactIndex(
      [term('a', 'Alpha', [{ text: 'zork' }]), term('b', 'Beta', [{ text: 'zork blat' }])],
      lexicon,
    );
    const r = findExactFixes(say('we met zork blat'), index);
    expect(r.fixes).toEqual([]);
    expect(r.suggestions.map((s) => s.reason)).toEqual(['overlap', 'overlap']);
  });

  it('keeps a blocked form as an overlap blocker, so it cannot turn into a wrong replacement', () => {
    const forms = [{ text: 'zork' }];
    const conflict = buildExactIndex(
      [
        term('a', 'Alpha', forms),
        term('b', 'Beta', [{ text: 'zork blat' }]),
        term('c', 'Gamma', [{ text: 'zork blat' }]),
      ],
      lexicon,
    );
    expect(conflict.blocked.get('zork blat')).toBe('ambiguous-form');
    const r = findExactFixes(say('we met zork blat'), conflict);
    expect(r.fixes).toEqual([]);
    expect(r.suggestions.map((s) => [s.termId, s.reason])).toEqual([['a', 'overlap']]);
    // Same with a form equal to a term spelling, and with an opt-in on the short form.
    const equal = buildExactIndex(
      [
        term('a', 'Alpha', [{ text: 'zork', optIn: true }]),
        term('k', 'Zork Blat', [{ text: 'zork blat' }]),
      ],
      lexicon,
    );
    expect(equal.blocked.get('zork blat')).toBe('equals-term');
    expect(findExactFixes(say('we met zork blat'), equal).fixes).toEqual([]);
    // Alone, the short form still fixes.
    expect(ids(findExactFixes(say('we met zork today'), equal))).toEqual(['a']);
  });

  it('never changes part of an already-correct term, with or without learned forms', () => {
    // Longer term without learned forms, short form opted in.
    const longer = buildExactIndex(
      [term('a', 'Alpha', [{ text: 'zork', optIn: true }]), term('z', 'Zork Blat', [])],
      lexicon,
    );
    const r = findExactFixes(say('we met Zork Blat'), longer);
    expect(r.fixes).toEqual([]);
    expect(r.suggestions.map((s) => s.reason)).toEqual(['overlap']);
    // Alone, the short form still fixes.
    expect(ids(findExactFixes(say('we met zork today'), longer))).toEqual(['a']);
    // Shorter term without learned forms, longer learned form that contains it.
    const shorter = buildExactIndex(
      [term('k', 'Zork', []), term('b', 'Beta', [{ text: 'zork blat', optIn: true }])],
      lexicon,
    );
    const s2 = findExactFixes(say('we met zork blat'), shorter);
    expect(s2.fixes).toEqual([]);
    expect(s2.suggestions.map((s) => s.reason)).toEqual(['overlap']);
    // A term longer than eight words, and a term with a frozen word, are protected too.
    const long = 'Zork Blat Regional Airport Automated People Mover Control System';
    const withLong = buildExactIndex(
      [term('a', 'Alpha', [{ text: 'zork', optIn: true }]), term('l', long, [])],
      lexicon,
    );
    const lr = findExactFixes(say(`we met ${long}`), withLong);
    expect(lr.fixes).toEqual([]);
    expect(lr.suggestions.map((s) => s.reason)).toEqual(['overlap']);
    const frozen = say('we met Zork Blat').map((w, i) => (i === 3 ? { ...w, frozen: true } : w));
    const fr = findExactFixes(frozen, longer);
    expect(fr.fixes).toEqual([]);
    expect(fr.suggestions.map((s) => s.reason)).toEqual(['overlap']);
    // The same holds for a blocked learned form whose last word is frozen.
    const conflicted = buildExactIndex(
      [
        term('a', 'Alpha', [{ text: 'zork', optIn: true }]),
        term('b', 'Beta', [{ text: 'zork blat' }]),
        term('c', 'Gamma', [{ text: 'zork blat' }]),
      ],
      lexicon,
    );
    expect(findExactFixes(frozen, conflicted).fixes).toEqual([]);
    // A disabled term does not block.
    const off = buildExactIndex(
      [term('a', 'Alpha', [{ text: 'zork', optIn: true }]), term('z', 'Zork Blat', [], false)],
      lexicon,
    );
    expect(ids(findExactFixes(say('we met Zork Blat'), off))).toEqual(['a']);
  });

  it('fails closed on an empty or tiny lexicon and honors listed abbreviations and numbers', () => {
    expect(createLexiconGuard([])).toBeNull();
    expect(createLexiconGuard(['', '  ', '...'])).toBeNull();
    expect(createLexiconGuard(['the', 'we'])).toBeNull(); // below the default minimum
    const bad = buildExactIndex(
      [term('z', 'Zorbax', [{ text: 'zorbex', optIn: true }])],
      createLexiconGuard([]),
    );
    expect(findExactFixes(say('we met Zorbex'), bad).fixes).toEqual([]);
    const guard = createLexiconGuard(['e.g.', '3d', 'plan'], { minWords: 1 })!;
    expect(guard.isWord('e.g.')).toBe(true);
    expect(guard.isWord('3D')).toBe(true);
    expect(guard.isWord('u.s.a')).toBe(true);
    expect(guard.isWord('q9x')).toBe(true);
  });

  describe('word guard classes that are never auto-replaced', () => {
    const g = createLexiconGuard(['white', 'board', 'plan', 'quokka', 'syzygy', 'keys'], {
      minWords: 1,
    })!;

    it('treats acronyms as words, using the original casing', () => {
      expect(g.isWord('DVD')).toBe(true);
      expect(g.isWord('RSI')).toBe(true);
      expect(g.isWord('HIPAA')).toBe(true);
      for (const t of ['DVDs', 'RSIs', "RSI's", 'DVD\u2019s', 'DVDs.'])
        expect(g.isWord(t, true)).toBe(true);
      expect(g.isWord('Dvds')).toBe(false);
      expect(g.isWord('Zorbex')).toBe(false); // not an acronym, not a word: still eligible
    });

    it('treats digits, contractions and dotted abbreviations as words', () => {
      for (const t of ['q9x', '3rd', "don't", "we're", "y'all", 'u.s.a'])
        expect(g.isWord(t)).toBe(true);
    });

    it('treats interjections as words', () => {
      for (const t of ['hmm', 'Hmm', 'mm', 'mhm', 'uh', 'um', 'umm', 'erm', 'ah', 'uh-huh', 'hm'])
        expect(g.isWord(t)).toBe(true);
    });

    it('treats a compound of two listed words as a word, and inflections of them', () => {
      expect(g.isWord('whiteboard')).toBe(true);
      expect(g.isWord('whiteboards')).toBe(true);
      expect(g.isWord('planboard')).toBe(true);
    });

    it('treats short unlisted tokens as words, lower case too', () => {
      expect(g.isWord('dvd', true)).toBe(true);
      expect(g.isWord('rsi', true)).toBe(true);
      expect(g.isWord('kee')).toBe(false); // one piece of a multiword form stays eligible
    });

    it('still lets a longer unlisted token through as a candidate', () => {
      expect(g.isWord('zorbex')).toBe(false);
      expect(g.isWord('keystonee')).toBe(false);
    });

    it('blocks a learned form made only of these classes', () => {
      const idx = buildExactIndex(
        [
          term('d', 'Digital Video Disc', [{ text: 'DVD' }]),
          term('r', 'Repetitive Strain Injury', [{ text: 'rsi' }]),
          term('w', 'White Board', [{ text: 'whiteboard' }]),
          term('h', 'Hammond', [{ text: 'Hmm' }]),
        ],
        g,
      );
      const r = findExactFixes(say('we met a dvd rsi whiteboard hmm'), idx);
      expect(r.fixes).toEqual([]);
    });
  });

  it('merges aliases of one form so order does not matter', () => {
    const a = buildExactIndex(
      [
        term('p', 'Penn', [
          { text: 'pen', optIn: true },
          { text: 'PEN.', rejectedOccurrences: 1 },
        ]),
      ],
      lexicon,
    );
    const b = buildExactIndex(
      [
        term('p', 'Penn', [
          { text: 'PEN.', rejectedOccurrences: 1 },
          { text: 'pen', optIn: true },
        ]),
      ],
      lexicon,
    );
    expect(a.byForm.get('pen')).toEqual(b.byForm.get('pen'));
    // Only one alias opted in: the lexical rule still applies.
    expect(a.byForm.get('pen')?.optIn).toBe(false);
  });

  it('blocks a form equal to a term spelling and ignores disabled terms', () => {
    const index = buildExactIndex(
      [term('a', 'Acme', [{ text: 'acme' }]), term('b', 'Acme', [{ text: 'zork' }], false)],
      lexicon,
    );
    expect(index.blocked.get('acme')).toBe('equals-term');
    expect(findExactFixes(say('we met zork'), index).fixes).toEqual([]);
  });

  it('handles multiword forms, a gap, another track and a form already spelled as the term', () => {
    const index = buildExactIndex([term('k', 'Keystone', [{ text: 'kee stoan' }])], lexicon);
    expect(ids(findExactFixes(say('we met kee stoan today'), index))).toEqual(['k']);
    const gap = say('we met kee stoan');
    gap[3] = { ...gap[3]!, startMs: gap[3]!.startMs + 600, endMs: gap[3]!.endMs + 600 };
    expect(findExactFixes(gap, index).fixes).toEqual([]);
    const tracks = say('we met kee stoan');
    tracks[3] = { ...tracks[3]!, track: 'mic' };
    expect(findExactFixes(tracks, index).fixes).toEqual([]);
    expect(
      findExactFixes(
        say('we met Keystone'),
        buildExactIndex(
          [term('k', 'Keystone', [{ text: 'keystone ' }, { text: 'kee stoan' }])],
          lexicon,
        ),
      ).fixes,
    ).toEqual([]);
  });

  it('suppresses a rejected occurrence after a small shift and keeps the others as new', () => {
    const idx = buildExactIndex([term('z', 'Zorbax', [{ text: 'zorbex' }])], lexicon);
    const words = say('we met Zorbex and then we all met Zorbex');
    const rejected = [occurrenceKey(undefined, 'zorbex', words[2]!.startMs + 300)]; // reprocess shifted it by 300 ms
    const r = findExactFixes(words, idx, rejected);
    expect(r.fixes.map((f) => f.start)).toEqual([8]);
  });

  it('falls back to suggestions when a rejection cannot be tied to one occurrence', () => {
    const idx = buildExactIndex([term('z', 'Zorbax', [{ text: 'zorbex' }])], lexicon);
    // Larger shift: the old rejection finds no candidate, so the form on that track is held back.
    const words = say('we met Zorbex and Zorbex');
    const far = [occurrenceKey(undefined, 'zorbex', 20_000)];
    const r = findExactFixes(words, idx, far);
    expect(r.fixes).toEqual([]);
    expect(r.suggestions.map((s) => s.reason)).toEqual([
      'unresolved-rejection',
      'unresolved-rejection',
    ]);
    // Two close occurrences inside one window cannot be told apart.
    const close = say('Zorbex Zorbex');
    const one = [occurrenceKey(undefined, 'zorbex', close[0]!.startMs)];
    const rc = findExactFixes(close, idx, one);
    expect(rc.fixes).toEqual([]);
    expect(rc.suggestions.map((s) => s.reason)).toEqual([
      'ambiguous-relocation',
      'ambiguous-relocation',
    ]);
    // A rejection on another track does not affect this one.
    const other = [{ ...occurrenceKey('mic', 'zorbex', 700) }];
    expect(findExactFixes(say('we met Zorbex'), idx, other).fixes).toHaveLength(1);
  });

  it('relocates by the actual start, not the rounded one, on both sides of 500 ms', () => {
    const idx = buildExactIndex([term('z', 'Zorbax', [{ text: 'zorbex' }])], lexicon);
    const at = (...starts: number[]): ExactWord[] =>
      starts.map((startMs) => ({ text: 'Zorbex', startMs, endMs: startMs + 300 }));
    const stored = [occurrenceKey(undefined, 'zorbex', 1_000)];
    // 1,510 ms is 510 ms away: it rounds to 1,500 but is outside the window, so the rejection stays
    // unresolved and the far second candidate is not fixed either.
    const outside = findExactFixes(at(1_510, 5_000), idx, stored);
    expect(outside.fixes).toEqual([]);
    expect(outside.suggestions.map((s) => s.reason)).toEqual([
      'unresolved-rejection',
      'unresolved-rejection',
    ]);
    // 1,500 ms is exactly 500 ms away: inside the window, so it is the rejected occurrence and the far one fixes.
    const inside = findExactFixes(at(1_500, 5_000), idx, stored);
    expect(inside.fixes.map((f) => f.start)).toEqual([1]);
  });

  it('treats a phrase from the guard as a real phrase', () => {
    const base = createLexiconGuard(['we', 'met'], { minWords: 1 })!;
    const guard = { ...base, isPhrase: (t: readonly string[]) => t.join(' ') === 'blat zork' };
    const idx = buildExactIndex([term('a', 'Alpha', [{ text: 'blat zork' }])], guard);
    expect(findExactFixes(say('we met blat zork'), idx).suggestions[0]?.reason).toBe('real-word');
  });

  it('stops fixing a form after two distinct rejected occurrences', () => {
    const idx = buildExactIndex(
      [
        term('z', 'Zorbax', [
          { text: 'zorbex', rejectedOccurrences: EXACT_FORM_LIMITS.formRejectionLimit },
        ]),
      ],
      lexicon,
    );
    const r = findExactFixes(say('we met Zorbex'), idx);
    expect(r.fixes).toEqual([]);
    expect(r.suggestions[0]?.reason).toBe('form-rejected');
  });

  it('rounds the occurrence key to 250 ms', () => {
    expect(occurrenceKey('mic', 'a b', 1_110).startMs).toBe(1_000);
    expect(occurrenceKey(undefined, 'a', 1_130).startMs).toBe(1_250);
  });

  it('never invents speech: unmatched words and counts are unchanged', () => {
    const idx = buildExactIndex([term('z', 'Zorbax', [{ text: 'zorbex' }])], lexicon);
    const words = say('the plan is good');
    const r = findExactFixes(words, idx);
    expect(applyExactFixes(words, r.fixes)).toEqual(words);
  });
});
