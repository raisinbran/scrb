import { resolveSpeakerId } from './corrections.ts';
import type {
  Correction,
  Gap,
  Segment,
  Speaker,
  SpeakerOverride,
  TranscriptFile,
  Word,
} from './formats/transcript.ts';

/** Pure transcript cut for trimming a recording. See docs/plans/recording-trim-20261208.md. */

export interface TrimWindow {
  /** Where the kept audio starts on the meeting timeline. */
  startMs: number;
  /** Where it ends, exclusive. */
  endMs: number;
}

export interface TrimReport {
  keptDurationMs: number;
  removedWords: number;
  removedSegments: number;
  removedSpeakerIds: string[];
  /** Named speakers who had words before the cut and have none after it. */
  namedSpeakersEmptied: string[];
  correctionsRemoved: number;
  overridesRemoved: number;
  /** Kept words whose manual speaker assignment could not be preserved (overlapping overrides). */
  attributionChanged: number;
}

export interface TrimmedTranscript {
  transcript: TranscriptFile;
  report: TrimReport;
}

function checkWindow({ startMs, endMs }: TrimWindow): void {
  if (!Number.isInteger(startMs) || !Number.isInteger(endMs) || startMs < 0 || endMs <= startMs) {
    throw new RangeError('Trim window must be whole milliseconds with 0 <= start < end');
  }
}

/** A word stays when its midpoint is inside the window. */
function keepsWord(word: Word, { startMs, endMs }: TrimWindow): boolean {
  const middle = (word.startMs + word.endMs) / 2;
  return middle >= startMs && middle < endMs;
}

function shiftTime(time: number, window: TrimWindow): number {
  return Math.min(Math.max(time - window.startMs, 0), window.endMs - window.startMs);
}

function shiftSpan<T extends { startMs: number; endMs: number }>(span: T, window: TrimWindow): T {
  return {
    ...span,
    startMs: shiftTime(span.startMs, window),
    endMs: shiftTime(span.endMs, window),
  };
}

function clipSpan<T extends { startMs: number; endMs: number }>(
  span: T,
  window: TrimWindow,
): T | null {
  if (span.endMs <= window.startMs || span.startMs >= window.endMs) return null;
  const clipped = shiftSpan(span, window);
  return clipped.endMs > clipped.startMs ? clipped : null;
}

function cutSegments(segments: Segment[], window: TrimWindow): Segment[] {
  const kept: Segment[] = [];
  for (const segment of segments) {
    const words = segment.words
      .filter((word) => keepsWord(word, window))
      .map((word) => shiftSpan(word, window));
    if (words.length > 0) kept.push({ ...segment, words });
  }
  return kept;
}

function cutCorrections(
  corrections: Correction[],
  survivingWords: Set<string>,
  window: TrimWindow,
): Correction[] {
  // A correction with any removed word goes whole, so none half-survives.
  let kept = corrections.filter((c) => c.wordIds.every((id) => survivingWords.has(id)));
  // A hidden correction whose replacement was removed has nothing left to hide behind. Chains
  // (A hidden by B hidden by C) unwind one link per pass until nothing more changes.
  for (;;) {
    const ids = new Set(kept.map((c) => c.id));
    const next = kept.filter((c) => c.supersededBy === null || ids.has(c.supersededBy));
    if (next.length === kept.length) break;
    kept = next;
  }
  return kept.map((c) => ({ ...c, original: shiftSpan(c.original, window) }));
}

function keepSpeakers(
  speakers: Speaker[],
  segments: Segment[],
  overrides: SpeakerOverride[],
): Speaker[] {
  const byId = new Map(speakers.map((speaker) => [speaker.id, speaker]));
  const keep = new Set<string>();
  for (const segment of segments) keep.add(segment.speakerId);
  for (const override of overrides) keep.add(override.speakerId);
  for (const speaker of speakers) if (speaker.userNamed) keep.add(speaker.id);
  // Whoever a kept speaker was merged into must stay, or the merge chain breaks.
  for (const id of [...keep]) {
    let next = byId.get(id)?.mergedInto ?? null;
    while (next !== null && !keep.has(next)) {
      keep.add(next);
      next = byId.get(next)?.mergedInto ?? null;
    }
  }
  return speakers.filter((speaker) => keep.has(speaker.id));
}

const middleOf = (word: Word): number => (word.startMs + word.endMs) / 2;

/** Same rule as display: the latest override covering the word's midpoint wins, ends included. */
function overrideIndexFor(overrides: SpeakerOverride[], track: string, word: Word): number {
  for (let i = overrides.length - 1; i >= 0; i -= 1) {
    const o = overrides[i] as SpeakerOverride;
    const at = middleOf(word);
    if (o.track === track && at >= o.startMs && at <= o.endMs) return i;
  }
  return -1;
}

/** Words per speaker as shown: manual assignments first, then merges followed. */
function wordsBySpeaker(transcript: TranscriptFile): Map<string, number> {
  const counts = new Map<string, number>();
  for (const segment of transcript.segments) {
    for (const word of segment.words) {
      const at = overrideIndexFor(transcript.speakerOverrides, segment.track, word);
      const id = transcript.speakerOverrides[at]?.speakerId ?? segment.speakerId;
      const shown = resolveSpeakerId(transcript, id);
      counts.set(shown, (counts.get(shown) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * Clips overrides to the window, then widens each to cover every kept word it governed before the
 * cut, because clamping a boundary word moves its midpoint. Returns the overrides and how many
 * kept words still end up under a different override than before.
 */
function cutOverrides(
  source: TranscriptFile,
  segments: Segment[],
  window: TrimWindow,
): { overrides: SpeakerOverride[]; changed: number } {
  const duration = window.endMs - window.startMs;
  const spans = source.speakerOverrides.map((o) => ({
    ...o,
    startMs: shiftTime(o.startMs, window),
    endMs: shiftTime(o.endMs, window),
    live: o.endMs > window.startMs && o.startMs < window.endMs,
  }));
  const governed: { index: number; word: Word }[] = [];
  for (const segment of source.segments) {
    for (const word of segment.words) {
      if (!keepsWord(word, window)) continue;
      const index = overrideIndexFor(source.speakerOverrides, segment.track, word);
      if (index >= 0) governed.push({ index, word: shiftSpan(word, window) });
    }
  }
  for (const { index, word } of governed) {
    const span = spans[index] as (typeof spans)[number];
    span.live = true;
    span.startMs = Math.min(span.startMs, Math.max(0, Math.floor(middleOf(word))));
    span.endMs = Math.max(span.endMs, Math.min(duration, Math.ceil(middleOf(word))));
  }
  const overrides = spans
    .filter((o) => o.live && o.endMs > o.startMs)
    .map((o) => ({
      id: o.id,
      track: o.track,
      startMs: o.startMs,
      endMs: o.endMs,
      speakerId: o.speakerId,
    }));
  // Overrides keep their order, so "latest wins" still means the same one.
  let changed = 0;
  const afterWords = new Map(
    segments.flatMap((s) => s.words.map((w) => [w.id, [s.track, w] as const])),
  );
  for (const segment of source.segments) {
    for (const original of segment.words) {
      const placed = afterWords.get(original.id);
      if (!placed) continue;
      const before = overrideIndexFor(source.speakerOverrides, segment.track, original);
      const now = overrideIndexFor(overrides, placed[0], placed[1]);
      const wasId = source.speakerOverrides[before]?.id ?? null;
      const nowId = overrides[now]?.id ?? null;
      if (wasId !== nowId) changed += 1;
    }
  }
  return { overrides, changed };
}

/**
 * Cuts the transcript to `window` and shifts it to start at 0. Every kept time is clamped into
 * `[0, endMs - startMs]`. The undo and redo stacks are cleared, and `revision` goes up by one.
 */
export function trimTranscript(source: TranscriptFile, window: TrimWindow): TrimmedTranscript {
  checkWindow(window);
  const segments = cutSegments(source.segments, window);
  const survivingWords = new Set(segments.flatMap((s) => s.words.map((w) => w.id)));
  const corrections = cutCorrections(source.corrections, survivingWords, window);
  const cut = cutOverrides(source, segments, window);
  const speakerOverrides = cut.overrides;
  const gaps = source.gaps.flatMap((gap: Gap) => {
    const clipped = clipSpan(gap, window);
    return clipped ? [clipped] : [];
  });
  const speakers = keepSpeakers(source.speakers, segments, speakerOverrides);

  const keptSpeakerIds = new Set(speakers.map((speaker) => speaker.id));
  const result: TranscriptFile = {
    ...source,
    revision: source.revision + 1,
    speakers,
    segments,
    gaps,
    corrections,
    speakerOverrides,
    undoStack: [],
    redoStack: [],
  };
  const before = wordsBySpeaker(source);
  const after = wordsBySpeaker(result);
  const report: TrimReport = {
    keptDurationMs: window.endMs - window.startMs,
    removedWords: source.segments.reduce((n, s) => n + s.words.length, 0) - survivingWords.size,
    removedSegments: source.segments.length - segments.length,
    removedSpeakerIds: source.speakers.filter((s) => !keptSpeakerIds.has(s.id)).map((s) => s.id),
    namedSpeakersEmptied: source.speakers
      .filter((s) => s.userNamed && (before.get(s.id) ?? 0) > 0 && (after.get(s.id) ?? 0) === 0)
      .map((s) => s.id),
    correctionsRemoved: source.corrections.length - corrections.length,
    overridesRemoved: source.speakerOverrides.length - speakerOverrides.length,
    attributionChanged: cut.changed,
  };
  return { transcript: result, report };
}

/** What a trim would remove, for the confirm dialog. Does not change anything. */
export function previewTranscriptTrim(source: TranscriptFile, window: TrimWindow): TrimReport {
  return trimTranscript(source, window).report;
}
