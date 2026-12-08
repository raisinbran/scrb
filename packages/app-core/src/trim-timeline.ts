import type { AudioSpan } from './recovery.ts';

/** Pure timeline math for trimming a recording. See docs/plans/recording-trim-20261208.md. */

export interface TrimWindowNs {
  startNs: number;
  endNs: number;
}

/** The fields of a sealed chunk that a trim reads. Recorded and imported chunks both have them. */
export interface ManifestChunk {
  file: string;
  seq: number;
  startNs: number;
  endNs: number;
  rate: number;
  preSkip: number;
  openReason: string;
  closeReason: string;
  state: 'complete' | 'recovered';
}

/** A `chunks.json` as written by capture, recovery or import (`origin` tells which). */
export interface ManifestTrack {
  schemaVersion: 2;
  origin: 'recorded' | 'imported';
  endedBy: 'stop' | 'crash';
  endNs: number;
  gaps: readonly AudioSpan[];
  chunks: readonly ManifestChunk[];
}

/** A chunk plus the trim that last wrote its stamps (0 for an untouched original). */
export interface TrimmedChunk extends ManifestChunk {
  generation: number;
}

export type ChunkAction =
  /** Entirely inside the window: copy the file unchanged. */
  | { action: 'copy'; chunk: TrimmedChunk }
  /** Crosses a boundary: decode, cut to `[fromNs, toNs)` on the old timeline, and re-encode. */
  | { action: 'reencode'; chunk: TrimmedChunk; fromNs: number; toNs: number };

export interface TrimmedTrack extends Omit<ManifestTrack, 'chunks' | 'gaps'> {
  chunks: TrimmedChunk[];
  gaps: AudioSpan[];
  /**
   * Where the whole meeting ends on this timeline. A track can end earlier, for instance when
   * both tracks stop at 20 s and the meeting stays paused until 40 s. Recovery must use this value
   * rather than the last chunk, and a trim never invents a recorder stop to carry it.
   */
  meetingEndNs: number;
}

export interface TrackCut {
  track: TrimmedTrack;
  /** One entry per kept chunk, in order, so the writer knows which files to copy or re-encode. */
  actions: ChunkAction[];
}

function checkWindow({ startNs, endNs }: TrimWindowNs): void {
  if (
    !Number.isSafeInteger(startNs) ||
    !Number.isSafeInteger(endNs) ||
    startNs < 0 ||
    endNs <= startNs
  ) {
    throw new RangeError('Trim window must be whole nanoseconds with 0 <= start < end');
  }
}

function clipGap(gap: AudioSpan, window: TrimWindowNs): AudioSpan | null {
  const startNs = Math.max(gap.startNs, window.startNs);
  const endNs = Math.min(gap.endNs, window.endNs);
  if (endNs <= startNs) return null;
  return { ...gap, startNs: startNs - window.startNs, endNs: endNs - window.startNs };
}

/**
 * Cuts one sealed track to the window and moves it to start at 0. Chunks wholly inside keep their
 * files; the chunk holding either boundary is marked for re-encoding with the new `generation`,
 * because its stamps are rewritten on the new timeline.
 */
export function cutTrack(
  track: ManifestTrack | TrimmedTrack,
  window: TrimWindowNs,
  generation: number,
  /** The meeting's end before the cut. Defaults to the one a previous trim recorded, else the track's. */
  meetingEndNs?: number,
): TrackCut {
  checkWindow(window);
  const actions: ChunkAction[] = [];
  const chunks: TrimmedChunk[] = [];
  for (const source of track.chunks) {
    const chunk: TrimmedChunk = { generation: 0, ...source };
    if (chunk.endNs <= window.startNs || chunk.startNs >= window.endNs) continue;
    const inside = chunk.startNs >= window.startNs && chunk.endNs <= window.endNs;
    const fromNs = Math.max(chunk.startNs, window.startNs);
    const toNs = Math.min(chunk.endNs, window.endNs);
    const moved: TrimmedChunk = {
      ...chunk,
      startNs: fromNs - window.startNs,
      endNs: toNs - window.startNs,
      generation: inside ? chunk.generation : generation,
    };
    chunks.push(moved);
    actions.push(inside ? { action: 'copy', chunk } : { action: 'reencode', chunk, fromNs, toNs });
  }
  const gaps = track.gaps.flatMap((gap) => {
    const clipped = clipGap(gap, window);
    return clipped ? [clipped] : [];
  });
  const rebase = (ns: number): number => Math.max(0, Math.min(ns, window.endNs) - window.startNs);
  const previousEnd = meetingEndNs ?? ('meetingEndNs' in track ? track.meetingEndNs : track.endNs);
  const cut: TrimmedTrack = {
    ...track,
    chunks,
    gaps,
    endNs: rebase(track.endNs),
    meetingEndNs: rebase(Math.max(previousEnd, track.endNs)),
  };
  return { track: cut, actions };
}

/**
 * How many nanoseconds to subtract from a chunk's embedded start stamp to place it on the current
 * timeline: the sum of the shifts of every trim made after the chunk was last stamped. `shifts[g - 1]` is the
 * start shift of trim `g`. A chunk re-encoded by trim `g` already carries stamps on that trim's new
 * timeline, so only the later trims apply to it.
 */
export function stampShiftNs(chunkGeneration: number, shifts: readonly number[]): number {
  return shifts.slice(chunkGeneration).reduce((sum, shift) => sum + shift, 0);
}

/** One line of `session.log`. Unknown fields pass through untouched. */
export interface SessionLine {
  event: string;
  atNs: number;
  seq: number;
  [key: string]: unknown;
}

/**
 * Rebases session events onto the trimmed timeline so a later recovery cannot read the discarded
 * one. Events outside the window are dropped, except that state still open at the start is carried
 * in by a synthetic event at 0: a pause (so the pause is still known), a failed meeting stream,
 * and the `open` event, which holds the whole-computer flag. A pause or failure still open at the
 * end keeps its start and loses its end, which recovery reads as running to the end.
 */
export function rebaseSessionEvents(
  events: readonly SessionLine[],
  window: TrimWindowNs,
): SessionLine[] {
  checkWindow(window);
  const out: SessionLine[] = [];
  const inside = (at: number): boolean => at >= window.startNs && at <= window.endNs;
  const moved = (event: SessionLine): SessionLine => ({
    ...event,
    atNs: Math.max(0, event.atNs - window.startNs),
  });
  let paused: SessionLine | null = null;
  let failed: SessionLine | null = null;
  for (const event of events) {
    if (event.atNs < window.startNs) {
      if (event.event === 'open') out.push(moved(event));
      if (event.event === 'pause') paused = event;
      if (event.event === 'resume') paused = null;
      if (event.event === 'meetingFailed') failed ??= event;
      if (event.event === 'meetingOpened') failed = null;
    }
  }
  const carry = (event: SessionLine | null): void => {
    if (event) out.push({ ...event, atNs: 0 });
  };
  carry(paused);
  carry(failed);
  for (const event of events) {
    if (!inside(event.atNs) || event.atNs < window.startNs) continue;
    out.push(moved(event));
  }
  return out;
}
