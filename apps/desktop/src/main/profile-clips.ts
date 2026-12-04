import type {
  ProfileClip,
  Speaker,
  TimelineGap,
  TranscriptSegment,
  TranscriptWord,
  TrackKind,
} from '@scrb/contracts';

/** A sample shorter than this is only used when nothing longer exists. */
export const MIN_CLIP_MS = 4000;
/** Long enough to judge a voice. */
export const GOOD_CLIP_MS = 6000;
export const MAX_CLIP_MS = 10_000;
/** Openings often hold greetings and setup noise. */
export const SKIP_START_MS = 30_000;
export const MAX_CLIPS = 3;

type Choice = Pick<ProfileClip, 'startMs' | 'endMs' | 'track' | 'text'>;

const overlaps = (aStart: number, aEnd: number, bStart: number, bEnd: number) =>
  aStart < bEnd && bStart < aEnd;

interface Window {
  segment: TranscriptSegment;
  first: number;
  last: number;
  startMs: number;
  endMs: number;
  score: number;
}

/**
 * The best single-voice passage of one profile in one meeting, or null. The same input always gives
 * the same passage. A meeting where two speakers carry the profile is ambiguous and gives nothing.
 * A passage is a run of whole words inside one speaker turn, so it never starts or ends mid-word.
 * Runs of 6 to 10 seconds win over shorter ones, which are used only as a fallback.
 */
export function chooseClip(
  profileId: string,
  segments: readonly TranscriptSegment[],
  speakers: readonly Speaker[],
  gaps: readonly TimelineGap[],
): Choice | null {
  const own = speakers.filter((speaker) => speaker.profileId === profileId);
  if (own.length !== 1) return null;
  const speakerId = own[0]?.id;
  const others = segments.filter((segment) => segment.speakerId !== speakerId);
  const windows: Window[] = [];
  for (const segment of segments) {
    if (segment.speakerId !== speakerId) continue;
    const { words } = segment;
    for (let first = 0; first < words.length; first++) {
      const startMs = (words[first] as TranscriptWord).startMs;
      if (startMs < SKIP_START_MS) continue;
      let last = first;
      while (
        last + 1 < words.length &&
        (words[last + 1] as TranscriptWord).endMs - startMs <= MAX_CLIP_MS
      ) {
        last += 1;
      }
      const endMs = (words[last] as TranscriptWord).endMs;
      if (endMs - startMs < MIN_CLIP_MS) continue;
      if (others.some((other) => overlaps(startMs, endMs, other.startMs, other.endMs))) continue;
      const gapped = gaps.some(
        (gap) =>
          (gap.track === 'both' || gap.track === segment.track) &&
          overlaps(startMs, endMs, gap.startMs, gap.endMs),
      );
      if (gapped) continue;
      // More words are better; a corrected word is a sign the recognizer was unsure.
      const run = words.slice(first, last + 1);
      const corrected = run.filter((word) => word.state === 'corrected').length;
      windows.push({ segment, first, last, startMs, endMs, score: run.length - 2 * corrected });
    }
  }
  const good = windows.filter((window) => window.endMs - window.startMs >= GOOD_CLIP_MS);
  let best: Window | null = null;
  for (const window of good.length > 0 ? good : windows) {
    const better =
      best === null ||
      window.score > best.score ||
      (window.score === best.score &&
        (window.startMs < best.startMs ||
          (window.startMs === best.startMs && window.segment.id < best.segment.id)));
    if (better) best = window;
  }
  if (!best) return null;
  const track: TrackKind = best.segment.track;
  return {
    startMs: best.startMs,
    endMs: best.endMs,
    track,
    text: best.segment.words
      .slice(best.first, best.last + 1)
      .map((word) => word.text)
      .join(' '),
  };
}
