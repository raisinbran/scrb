import { describe, expect, it } from 'vitest';
import { wordsFromDecode } from './research/vocab_pass_apply.mts';

const decode = (segments) => JSON.stringify({ transcription: segments });
const tok = (text, p, from, to) => ({ text, p, offsets: { from, to } });

describe('vocabulary pass apply: saved decode input', () => {
  it('joins tokens into words with the mean probability', () => {
    const words = wordsFromDecode(
      decode([{ text: ' hello', tokens: [tok(' hel', 0.5, 0, 100), tok('lo', 0.9, 100, 200)] }]),
    );
    expect(words).toHaveLength(1);
    expect(words[0].text).toBe('hello');
    expect(words[0].confidence).toBeCloseTo(0.7);
  });

  it('stops on a token without a probability instead of treating it as zero', () => {
    expect(() =>
      wordsFromDecode(
        decode([{ text: ' hi', tokens: [{ text: ' hi', offsets: { from: 0, to: 10 } }] }]),
      ),
    ).toThrow('E_DECODE_NO_PROBABILITY');
  });

  it('stops on a segment with text and no tokens instead of reading it as silence', () => {
    expect(() => wordsFromDecode(decode([{ text: ' spoken words here' }]))).toThrow(
      'E_DECODE_NO_TOKENS',
    );
    expect(() => wordsFromDecode(decode([{ text: ' spoken', tokens: [] }]))).toThrow(
      'E_DECODE_NO_TOKENS',
    );
  });

  it('accepts a silent segment with no text', () => {
    expect(wordsFromDecode(decode([{ text: '', tokens: [] }]))).toEqual([]);
  });
});
