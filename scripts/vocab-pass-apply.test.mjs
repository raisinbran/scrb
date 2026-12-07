import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stripAnnotations, wordsFromDecode, writeWords } from './research/vocab_pass_apply.mts';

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

  it('drops a bracketed annotation spanning several words, as the scorer does', () => {
    const words = wordsFromDecode(
      decode([
        {
          text: ' hello [ background noise ] world',
          tokens: [
            tok(' hello', 0.9, 0, 100),
            tok(' [', 0.9, 100, 150),
            tok(' background', 0.9, 150, 250),
            tok(' noise', 0.9, 250, 350),
            tok(' ]', 0.9, 350, 400),
            tok(' world', 0.9, 400, 500),
          ],
        },
      ]),
    );
    expect(words.map((w) => w.text)).toEqual(['hello', 'world']);
  });

  it('cuts a parenthesised part out of a word and keeps the rest', () => {
    const w = (text) => ({ text, startMs: 0, endMs: 1, confidence: 1 });
    expect(stripAnnotations([w('a'), w('(laughs)'), w('b(x)c')]).map((x) => x.text)).toEqual([
      'a',
      'bc',
    ]);
  });

  it('writes confidence at full precision, so 0.5996 never becomes 0.6', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'vpa-')), 'w.json');
    writeWords(file, [{ text: 'a', startMs: 0, endMs: 1, confidence: 0.5996 }]);
    const written = JSON.parse(readFileSync(file, 'utf8'));
    expect(written.transcription[0].confidence).toBe(0.5996);
  });
});
