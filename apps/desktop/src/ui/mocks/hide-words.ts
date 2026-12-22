import type { HiddenWordCounts, TranscriptSegment, TranscriptWord } from '@scrb/contracts';

/** Mirrors the backend's fixed lists and rules (packages/storage/src/disfluency.ts) for mock mode. */
const FILLERS = new Set(['um', 'umm', 'uh', 'uhh', 'uhm', 'er', 'erm', 'hmm', 'hm', 'mm', 'mmm']);
const ELIGIBLE = new Set([
  'i',
  'we',
  'you',
  'they',
  'he',
  'she',
  'it',
  'the',
  'a',
  'an',
  'to',
  'of',
  'and',
  'but',
  'so',
  'is',
  'in',
  'on',
  'for',
  'with',
  "i'm",
  "we're",
  "it's",
  "that's",
]);
/** A comma between two of these blocks collapsing; plain repeats still collapse. */
const COMMA_BLOCKED = new Set(['it', 'you', 'so']);
const MAX_GAP_MS = 700;

const normal = (text: string) =>
  text
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
const endsSentence = (text: string) => /[.?!\u2026][\p{Pe}\p{Pf}"']*$/u.test(text.trim());
const endsWithComma = (text: string) => /[,;\u201a\uff0c][\p{Pe}\p{Pf}"']*$/u.test(text.trim());

/** Invented fixture: every 47th word becomes "um" and every 131st repeats the one before it. */
export function withDisfluencies(segments: TranscriptSegment[]): TranscriptSegment[] {
  let index = 0;
  return segments.map((segment) => {
    const words: TranscriptWord[] = [];
    for (const word of segment.words) {
      index += 1;
      if (index % 47 === 5) words.push({ ...word, text: 'um' });
      else if (index % 131 === 9 && words.length > 0) {
        const previous = words[words.length - 1] as TranscriptWord;
        words.push({ ...word, text: 'I', startMs: previous.endMs + 50 });
        words[words.length - 2] = { ...previous, text: 'I' };
      } else words.push(word);
    }
    return { ...segment, words };
  });
}

export interface HidingSwitches {
  fillers: boolean;
  repeats: boolean;
}

/** The filtered segments and what was hidden. A kept repeat starts where the stammer began. */
export function hideWords(
  segments: TranscriptSegment[],
  on: HidingSwitches,
): { segments: TranscriptSegment[]; hidden: HiddenWordCounts } {
  const hidden = { fillers: 0, repeats: 0 };
  const out: TranscriptSegment[] = [];
  for (const segment of segments) {
    const words: TranscriptWord[] = [];
    // Punctuation of fillers hidden since the last kept word, like the backend's hiddenAfter.
    let hiddenAfter: string[] = [];
    for (const word of segment.words) {
      const key = normal(word.text);
      if (on.fillers && word.correctionId === null && FILLERS.has(key)) {
        hidden.fillers += 1;
        hiddenAfter.push(word.text);
        continue;
      }
      const last = words[words.length - 1];
      if (
        on.repeats &&
        last !== undefined &&
        ELIGIBLE.has(key) &&
        key === normal(last.text) &&
        last.correctionId === null &&
        word.correctionId === null &&
        !endsSentence(last.text) &&
        !(
          COMMA_BLOCKED.has(key) && [last.text, ...hiddenAfter].some((text) => endsWithComma(text))
        ) &&
        word.startMs - last.endMs <= MAX_GAP_MS
      ) {
        words[words.length - 1] = { ...word, id: last.id, startMs: last.startMs };
        hidden.repeats += 1;
        hiddenAfter = [];
        continue;
      }
      words.push(word);
      hiddenAfter = [];
    }
    if (words.length === 0) continue;
    out.push({
      ...segment,
      startMs: words[0]?.startMs ?? segment.startMs,
      endMs: words[words.length - 1]?.endMs ?? segment.endMs,
      words,
    });
  }
  return { segments: out, hidden };
}
