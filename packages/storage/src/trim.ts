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
  const whole = corrections.filter((c) => c.wordIds.every((id) => survivingWords.has(id)));
  const keptIds = new Set(whole.map((c) => c.id));
  // A hidden correction whose wider replacement was removed has nothing left to hide behind.
  return whole
    .filter((c) => c.supersededBy === null || keptIds.has(c.supersededBy))
    .map((c) => ({ ...c, original: shiftSpan(c.original, window) }));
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

function wordsBySpeaker(segments: Segment[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const segment of segments) {
    counts.set(segment.speakerId, (counts.get(segment.speakerId) ?? 0) + segment.words.length);
  }
  return counts;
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
  const speakerOverrides = source.speakerOverrides.flatMap((override) => {
    const clipped = clipSpan(override, window);
    return clipped ? [clipped] : [];
  });
  const gaps = source.gaps.flatMap((gap: Gap) => {
    const clipped = clipSpan(gap, window);
    return clipped ? [clipped] : [];
  });
  const speakers = keepSpeakers(source.speakers, segments, speakerOverrides);

  const before = wordsBySpeaker(source.segments);
  const after = wordsBySpeaker(segments);
  const keptSpeakerIds = new Set(speakers.map((speaker) => speaker.id));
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
  };
  return {
    transcript: {
      ...source,
      revision: source.revision + 1,
      speakers,
      segments,
      gaps,
      corrections,
      speakerOverrides,
      undoStack: [],
      redoStack: [],
    },
    report,
  };
}

/** What a trim would remove, for the confirm dialog. Does not change anything. */
export function previewTranscriptTrim(source: TranscriptFile, window: TrimWindow): TrimReport {
  return trimTranscript(source, window).report;
}
