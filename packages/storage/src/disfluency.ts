import { resolveDisplay, type DisplaySegment, type DisplayToken } from './corrections.ts';
import type { TranscriptFile } from './formats/transcript.ts';

/**
 * Display-time hiding of filler words and immediate repeats. A separate layer over
 * `resolveDisplay`: it never edits stored words, and raw readers such as `activeSpeakers`
 * keep using the unfiltered display. Plan: docs/plans/filler-and-stutter-removal-20261208.md.
 */

/** Exact tokens hidden as fillers. "uh-huh", "mm-hm", "ah", "oh" and "okay" are not here. */
export const FILLER_WORDS: ReadonlySet<string> = new Set([
  'um',
  'umm',
  'uh',
  'uhh',
  'uhm',
  'er',
  'erm',
  'hmm',
  'hm',
  'mm',
  'mmm',
]);

/** Only these short function words are collapsed when repeated ("very very" never is). */
export const STUTTER_ELIGIBLE: ReadonlySet<string> = new Set([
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

/**
 * Words that often repeat legitimately across a comma ("if you drop it, it breaks",
 * "so, so"). A comma between two of them blocks collapsing; plain repeats still collapse.
 */
export const COMMA_BLOCKED: ReadonlySet<string> = new Set(['it', 'you', 'so']);

/** Longest gap between two repeated words for them to count as one stammer. */
export const MAX_REPEAT_GAP_MS = 700;

export interface DisfluencyOptions {
  fillers: boolean;
  repeats: boolean;
}

export interface DisfluencyCounts {
  fillers: number;
  repeats: number;
}

export interface FilteredToken extends DisplayToken {
  /**
   * Span to highlight and seek. Equals `startMs`/`endMs` unless this token stands for a
   * collapsed run, where it covers the whole run. `startMs`/`endMs` stay the last word's own.
   */
  highlightStartMs: number;
  highlightEndMs: number;
  /** Words folded into this token by repeat collapsing, not counting the kept one. */
  collapsedCount: number;
  /** Fillers hidden inside a collapsed run; their ids are in `wordIds`. */
  hiddenWithin: DisplayToken[];
  /** Filler tokens hidden directly after this token, so an edit across them can say so. */
  hiddenAfter: DisplayToken[];
}

export interface FilteredSegment extends Omit<DisplaySegment, 'tokens'> {
  tokens: FilteredToken[];
  /** Fillers hidden before the first visible token. */
  hiddenLeading: DisplayToken[];
}

export interface FilteredDisplay {
  segments: FilteredSegment[];
  counts: DisfluencyCounts;
}

/** Lowercase, straight apostrophes, edge punctuation removed. */
export function normalizeWord(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

function endsSentence(text: string): boolean {
  // Closers may be ASCII or typographic quotes and brackets (Unicode Pe and Pf).
  return /[.?!\u2026][\p{Pe}\p{Pf}"']*$/u.test(text.trim());
}

function endsWithComma(text: string): boolean {
  return /[,;\u201a\uff0c][\p{Pe}\p{Pf}"']*$/u.test(text.trim());
}

function isFiller(token: DisplayToken): boolean {
  return token.correctionId === null && FILLER_WORDS.has(normalizeWord(token.text));
}

function repeatKey(token: DisplayToken): string | null {
  if (token.correctionId !== null) return null;
  const word = normalizeWord(token.text);
  return STUTTER_ELIGIBLE.has(word) ? word : null;
}

function plain(token: DisplayToken): FilteredToken {
  return {
    ...token,
    highlightStartMs: token.startMs,
    highlightEndMs: token.endMs,
    collapsedCount: 0,
    hiddenWithin: [],
    hiddenAfter: [],
  };
}

/** True when `next` continues a stammer that ends at `last`. */
function continuesRun(last: FilteredToken, next: DisplayToken): boolean {
  const key = repeatKey(last);
  if (key === null || key !== repeatKey(next)) return false;
  // Only a visible sentence end blocks a run. A hidden filler that ends a sentence
  // ("I um. I agree") does not: owner decision 2026-12-18, the stammer still collapses.
  if (endsSentence(last.text)) return false;
  // A comma on a hidden filler between the two words is a clause boundary too.
  if (
    COMMA_BLOCKED.has(key) &&
    [last, ...last.hiddenAfter].some((token) => endsWithComma(token.text))
  ) {
    return false;
  }
  return next.startMs - last.endMs <= MAX_REPEAT_GAP_MS;
}

function filterSegment(
  segment: DisplaySegment,
  options: DisfluencyOptions,
  counts: DisfluencyCounts,
): FilteredSegment {
  const hiddenLeading: DisplayToken[] = [];
  const tokens: FilteredToken[] = [];
  for (const token of segment.tokens) {
    if (options.fillers && isFiller(token)) {
      counts.fillers += 1;
      (tokens.at(-1)?.hiddenAfter ?? hiddenLeading).push(token);
      continue;
    }
    const last = tokens.at(-1);
    if (options.repeats && last !== undefined && continuesRun(last, token)) {
      // Keep the last attempt as the visible word. Ids of every word it stands for,
      // hidden fillers included, stay consecutive so an edit across the run is valid.
      tokens[tokens.length - 1] = {
        ...plain(token),
        wordIds: [...last.wordIds, ...last.hiddenAfter.flatMap((h) => h.wordIds), ...token.wordIds],
        highlightStartMs: last.highlightStartMs,
        collapsedCount: last.collapsedCount + 1,
        hiddenWithin: [...last.hiddenWithin, ...last.hiddenAfter],
      };
      counts.repeats += 1;
      continue;
    }
    tokens.push(plain(token));
  }
  return { ...segment, tokens, hiddenLeading };
}

/** The display with the chosen filters applied, plus how many words were hidden. */
export function applyDisfluencyFilter(
  segments: DisplaySegment[],
  options: DisfluencyOptions,
): FilteredDisplay {
  const counts: DisfluencyCounts = { fillers: 0, repeats: 0 };
  const out: FilteredSegment[] = [];
  for (const segment of segments) {
    const filtered = filterSegment(segment, options, counts);
    if (filtered.tokens.length > 0) out.push(filtered);
  }
  return { segments: out, counts };
}

/** What could be hidden if both switches were on, for the "N can be hidden" badge. */
export function countHideable(segments: DisplaySegment[]): DisfluencyCounts {
  return applyDisfluencyFilter(segments, { fillers: true, repeats: true }).counts;
}

/** True when either switch is on, so callers can skip the filter layer entirely. */
export function anyHidden(options: DisfluencyOptions | undefined): options is DisfluencyOptions {
  return options !== undefined && (options.fillers || options.repeats);
}

/**
 * The one entry point for screen, search, export and summary input: `resolveDisplay`, then the
 * hiding layer. With both switches off (or no options) the result equals `resolveDisplay`.
 */
export function resolveFilteredDisplay(
  transcript: TranscriptFile,
  options?: DisfluencyOptions,
): DisplaySegment[] {
  const display = resolveDisplay(transcript);
  return anyHidden(options) ? applyDisfluencyFilter(display, options).segments : display;
}
