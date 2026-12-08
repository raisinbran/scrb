import { describe, expect, it } from 'vitest';
import type { SealedChunk, SealedTrack } from './recovery.ts';
import {
  cutTrack,
  rebaseSessionEvents,
  stampShiftNs,
  type SessionLine,
  type TrimmedTrack,
} from './trim-timeline.ts';

const SEC = 1e9;

function chunk(seq: number, startS: number, endS: number): SealedChunk {
  return {
    file: `${String(seq).padStart(6, '0')}.opus`,
    seq,
    startNs: startS * SEC,
    endNs: endS * SEC,
    rate: 48000,
    preSkip: 312,
    openReason: 'size',
    closeReason: 'size',
    state: 'complete',
  };
}

/** Five-second chunks, 0 to 30 s. */
function track(): SealedTrack {
  return {
    schemaVersion: 2,
    origin: 'recorded',
    endedBy: 'stop',
    endNs: 30 * SEC,
    chunks: [0, 5, 10, 15, 20, 25].map((s, i) => chunk(i, s, s + 5)),
    gaps: [{ kind: 'paused', track: 'both', startNs: 2 * SEC, endNs: 12 * SEC }],
  };
}

describe('cutTrack', () => {
  it('copies chunks inside the window and re-encodes the two boundary chunks', () => {
    const { track: out, actions } = cutTrack(track(), { startNs: 7 * SEC, endNs: 22 * SEC }, 1);
    expect(actions.map((a) => [a.chunk.seq, a.action])).toEqual([
      [1, 'reencode'],
      [2, 'copy'],
      [3, 'copy'],
      [4, 'reencode'],
    ]);
    const first = actions[0];
    expect(first?.action === 'reencode' && [first.fromNs, first.toNs]).toEqual([7 * SEC, 10 * SEC]);
    expect(out.chunks.map((c) => [c.startNs / SEC, c.endNs / SEC, c.generation])).toEqual([
      [0, 3, 1],
      [3, 8, 0],
      [8, 13, 0],
      [13, 15, 1],
    ]);
    expect(out.endNs).toBe(15 * SEC);
  });

  it('leaves the timeline contiguous when the cut falls on chunk boundaries', () => {
    const { track: out, actions } = cutTrack(track(), { startNs: 10 * SEC, endNs: 20 * SEC }, 1);
    expect(actions.every((a) => a.action === 'copy')).toBe(true);
    expect(out.chunks.map((c) => [c.startNs / SEC, c.endNs / SEC])).toEqual([
      [0, 5],
      [5, 10],
    ]);
  });

  it('clips gaps to the window and drops the ones outside', () => {
    const { track: out } = cutTrack(track(), { startNs: 5 * SEC, endNs: 10 * SEC }, 1);
    expect(out.gaps).toEqual([{ kind: 'paused', track: 'both', startNs: 0, endNs: 5 * SEC }]);
    const none = cutTrack(track(), { startNs: 20 * SEC, endNs: 25 * SEC }, 1).track;
    expect(none.gaps).toEqual([]);
  });

  it('ends a track that stops before the window ends at its own last chunk', () => {
    const short = { ...track(), endNs: 12 * SEC, chunks: track().chunks.slice(0, 3) };
    const { track: out } = cutTrack(short, { startNs: 5 * SEC, endNs: 25 * SEC }, 1);
    expect(out.endNs).toBe(7 * SEC);
  });

  it('gives an empty track when it ends before the window starts', () => {
    const { track: out, actions } = cutTrack(
      { ...track(), endNs: 3 * SEC, chunks: [chunk(0, 0, 3)] },
      { startNs: 10 * SEC, endNs: 20 * SEC },
      1,
    );
    expect(out.chunks).toEqual([]);
    expect(actions).toEqual([]);
    expect(out.endNs).toBe(0);
  });

  it('keeps earlier generations on copies across a second trim', () => {
    const first = cutTrack(track(), { startNs: 7 * SEC, endNs: 22 * SEC }, 1).track;
    const second: TrimmedTrack = cutTrack(first, { startNs: 4 * SEC, endNs: 12 * SEC }, 2).track;
    expect(second.chunks.map((c) => [c.startNs / SEC, c.endNs / SEC, c.generation])).toEqual([
      [0, 4, 2],
      [4, 8, 2],
    ]);
  });

  it('rejects a bad window', () => {
    expect(() => cutTrack(track(), { startNs: 5, endNs: 5 }, 1)).toThrow(RangeError);
    expect(() => cutTrack(track(), { startNs: -1, endNs: 5 }, 1)).toThrow(RangeError);
  });
});

describe('stampShiftNs', () => {
  it('applies only the trims made after a chunk was last stamped', () => {
    const shifts = [7, 4]; // trim 1 removed 7, trim 2 removed 4
    expect(stampShiftNs(0, shifts)).toBe(11);
    expect(stampShiftNs(1, shifts)).toBe(4);
    expect(stampShiftNs(2, shifts)).toBe(0);
  });

  it('places chunks the same way after two trims as one combined trim would', () => {
    const original = track();
    const first = cutTrack(original, { startNs: 7 * SEC, endNs: 25 * SEC }, 1).track;
    const second = cutTrack(first, { startNs: 4 * SEC, endNs: 12 * SEC }, 2).track;
    const combined = cutTrack(original, { startNs: 11 * SEC, endNs: 19 * SEC }, 1).track;
    expect(second.chunks.map((c) => [c.startNs, c.endNs])).toEqual(
      combined.chunks.map((c) => [c.startNs, c.endNs]),
    );
    // Rebuilding from the original stamps: stamp minus the shifts after that chunk's generation.
    const shifts = [7 * SEC, 4 * SEC];
    for (const c of second.chunks.filter((x) => x.generation === 0)) {
      const stamp = original.chunks.find((o) => o.seq === c.seq)!.startNs;
      expect(stamp - stampShiftNs(c.generation, shifts)).toBe(c.startNs);
    }
  });
});

function line(event: string, atS: number, seq: number, extra: object = {}): SessionLine {
  return { event, atNs: atS * SEC, seq, ...extra };
}

describe('rebaseSessionEvents', () => {
  const window = { startNs: 10 * SEC, endNs: 40 * SEC };

  it('keeps events inside the window, shifted, and drops the rest', () => {
    const out = rebaseSessionEvents(
      [
        line('open', 0, 1, { wholeComputer: true }),
        line('restart', 5, 2),
        line('restart', 20, 3),
        line('stop', 50, 4),
      ],
      window,
    );
    expect(out.map((e) => [e.event, e.atNs / SEC])).toEqual([
      ['open', 0],
      ['restart', 10],
    ]);
    expect(out[0]?.['wholeComputer']).toBe(true);
  });

  it('carries a pause that is still open at the start in at time 0', () => {
    const out = rebaseSessionEvents(
      [line('open', 0, 1), line('pause', 5, 2), line('resume', 15, 3)],
      window,
    );
    expect(out.map((e) => [e.event, e.atNs / SEC])).toEqual([
      ['open', 0],
      ['pause', 0],
      ['resume', 5],
    ]);
  });

  it('does not carry a pause that ended before the start', () => {
    const out = rebaseSessionEvents(
      [line('pause', 2, 1), line('resume', 4, 2), line('pause', 20, 3)],
      window,
    );
    expect(out.map((e) => [e.event, e.atNs / SEC])).toEqual([['pause', 10]]);
  });

  it('leaves a pause open at the end without its resume', () => {
    const out = rebaseSessionEvents([line('pause', 30, 1), line('resume', 60, 2)], window);
    expect(out.map((e) => e.event)).toEqual(['pause']);
  });

  it('carries an unrecovered meeting-stream failure in at time 0', () => {
    const out = rebaseSessionEvents(
      [line('meetingFailed', 3, 1), line('meetingOpened', 25, 2)],
      window,
    );
    expect(out.map((e) => [e.event, e.atNs / SEC])).toEqual([
      ['meetingFailed', 0],
      ['meetingOpened', 15],
    ]);
  });

  it('keeps a stop that falls inside the window', () => {
    const out = rebaseSessionEvents([line('stop', 30, 1, { commandId: 'c' })], window);
    expect(out).toEqual([{ event: 'stop', atNs: 20 * SEC, seq: 1, commandId: 'c' }]);
  });
});
