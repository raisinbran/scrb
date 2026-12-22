import { describe, expect, it } from 'vitest';
import type { TranscriptSegment } from '@scrb/contracts';
import { hideWords } from './hide-words.ts';

const BOTH = { fillers: true, repeats: true };

/** Words 300 ms long with 100 ms gaps, like the backend's disfluency tests. */
function segment(text: string, gaps: Record<number, number> = {}): TranscriptSegment {
  let at = 0;
  const words = text.split(' ').map((word, i) => {
    at += gaps[i] ?? 100;
    const out = {
      id: `w${i}`,
      text: word,
      startMs: at,
      endMs: at + 300,
      state: 'final' as const,
      correctionId: null,
    };
    at += 300;
    return out;
  });
  return { id: 's', speakerId: 'sp', track: 'meeting', startMs: 0, endMs: at, words };
}

const shown = (text: string, gaps?: Record<number, number>) =>
  hideWords([segment(text, gaps)], BOTH)
    .segments.flatMap((s) => s.words.map((w) => w.text))
    .join(' ');

/** Each case is the backend's expectation for the same input (disfluency.test.ts). */
describe('mock hiding matches the backend rules', () => {
  it.each([
    ['I I think', 'I think'],
    ['he he left', 'he left'],
    ['they they go', 'they go'],
    ["it's it's fine", "it's fine"],
    ['very very good', 'very very good'],
    ['no no no', 'no no no'],
    ['So. So we go', 'So. So we go'],
    ['I, I think', 'I think'],
    ['if it, it breaks', 'if it, it breaks'],
    ['if you, you go', 'if you, you go'],
    ['so, so good', 'so, so good'],
    ['it um, it breaks', 'it it breaks'],
    ['it um it breaks', 'it breaks'],
    ['I um. I agree', 'I agree'],
    ['I um, I agree', 'I agree'],
    ['it it breaks', 'it breaks'],
  ])('%s -> %s', (input, expected) => {
    expect(shown(input)).toBe(expected);
  });

  it('applies the 700 ms gap limit on both sides', () => {
    expect(shown('we we go', { 1: 700 })).toBe('we go');
    expect(shown('we we go', { 1: 701 })).toBe('we we go');
  });

  it('counts what it hides and widens the kept word to the whole stammer', () => {
    const result = hideWords([segment('I I um think')], BOTH);
    expect(result.hidden).toEqual({ fillers: 1, repeats: 1 });
    expect(result.segments[0]?.words[0]).toMatchObject({ id: 'w0', startMs: 100 });
  });
});
