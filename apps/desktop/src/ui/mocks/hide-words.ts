import type { HiddenWordCounts, TranscriptSegment, TranscriptWord } from '@scrb/contracts';

/** Mirrors the backend's fixed lists (packages/storage/src/disfluency.ts) for mock mode. */
const FILLERS = new Set(['um', 'umm', 'uh', 'uhh', 'uhm', 'er', 'erm', 'hmm', 'hm', 'mm', 'mmm']);
const ELIGIBLE = new Set([
  'i',
  'we',
  'you',
  'they',
  'it',
  'the',
  'a',
  'to',
  'of',
  'and',
  'but',
  'so',
]);
const MAX_GAP_MS = 700;

const normal = (text: string) =>
  text.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');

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
    for (const word of segment.words) {
      const key = normal(word.text);
      if (on.fillers && word.correctionId === null && FILLERS.has(key)) {
        hidden.fillers += 1;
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
        !/[.?!]$/.test(last.text) &&
        word.startMs - last.endMs <= MAX_GAP_MS
      ) {
        words[words.length - 1] = { ...word, id: last.id, startMs: last.startMs };
        hidden.repeats += 1;
        continue;
      }
      words.push(word);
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
