import { describe, expect, it } from 'vitest';
import type { Correction, TranscriptFile } from '../src/formats/transcript.ts';
import { frozenWordIds, resolveDisplay } from '../src/corrections.ts';
import { previewTranscriptTrim, trimTranscript } from '../src/trim.ts';
import { segment, speaker, transcript, words } from './helpers.ts';

const SEC = 1000;

function correction(id: string, wordIds: string[], over: Partial<Correction> = {}): Correction {
  return {
    id,
    wordIds,
    replacement: 'fixed',
    original: { text: 'x', startMs: 10 * SEC, endMs: 11 * SEC, speakerId: 'a', track: 'meeting' },
    remember: false,
    state: 'active',
    supersededBy: null,
    createdAt: 't',
    updatedAt: 't',
    ...over,
  };
}

/** Invented talk: speaker a at 0-4.5 s, b at 10-14.5 s, c at 20-24.5 s. Words are 500 ms apart. */
function fixture(): TranscriptFile {
  const a = words('one two three four five six seven eight nine ten', 0);
  const b = words('alpha beta gamma delta epsilon zeta eta theta iota kappa', 10 * SEC);
  const c = words('red orange yellow green blue indigo violet pink grey brown', 20 * SEC);
  return {
    ...transcript(
      [segment('s1', 'a', a), segment('s2', 'b', b), segment('s3', 'c', c)],
      [speaker('a'), speaker('b'), speaker('c')],
    ),
    revision: 4,
  };
}

const shown = (t: TranscriptFile): string =>
  resolveDisplay(t)
    .flatMap((seg) => seg.tokens.map((token) => token.text))
    .join(' ');

const text = (t: TranscriptFile): string[] => t.segments.flatMap((s) => s.words.map((w) => w.text));

describe('trimTranscript', () => {
  it('keeps words by midpoint, shifts them, and clamps into the new duration', () => {
    const source = fixture();
    // Window 9.9 s to 14.8 s: "kappa" runs 14.5-14.9 with midpoint 14.7, so it stays and its end
    // is clamped to the new duration. "alpha" starts at 10.0, so it moves to 100 ms.
    const { transcript: out } = trimTranscript(source, { startMs: 9_900, endMs: 14_800 });
    expect(text(out)).toContain('kappa');
    const duration = 14_800 - 9_900;
    for (const word of out.segments.flatMap((s) => s.words)) {
      expect(word.startMs).toBeGreaterThanOrEqual(0);
      expect(word.endMs).toBeLessThanOrEqual(duration);
      expect(word.endMs).toBeGreaterThan(word.startMs);
    }
    expect(out.segments[0]?.words[0]?.startMs).toBe(100);
  });

  it('drops a boundary word whose midpoint is outside', () => {
    const { transcript: out } = trimTranscript(fixture(), { startMs: 10_300, endMs: 30_000 });
    // "alpha" spans 10.0-10.4 (midpoint 10.2): removed. "beta" spans 10.5-10.9: kept.
    expect(text(out)).not.toContain('alpha');
    expect(text(out)).toContain('beta');
  });

  it('removes empty segments, bumps the revision and clears undo history', () => {
    const source = fixture();
    source.undoStack = [{ id: 'h', label: 'x', corrections: [], speakers: [], overrides: [] }];
    source.redoStack = [{ id: 'r', label: 'x', corrections: [], speakers: [], overrides: [] }];
    const { transcript: out, report } = trimTranscript(source, {
      startMs: 9 * SEC,
      endMs: 16 * SEC,
    });
    expect(out.segments.map((s) => s.id)).toEqual(['s2']);
    expect(out.revision).toBe(5);
    expect(out.undoStack).toEqual([]);
    expect(out.redoStack).toEqual([]);
    expect(report).toMatchObject({ removedWords: 20, removedSegments: 2, keptDurationMs: 7 * SEC });
  });

  it('drops unnamed speakers with no words but keeps named ones, and reports them', () => {
    const source = fixture();
    source.speakers = [
      speaker('a'),
      { ...speaker('b'), userNamed: true, name: 'Bo' },
      speaker('c'),
    ];
    const { transcript: out, report } = trimTranscript(source, {
      startMs: 19 * SEC,
      endMs: 30 * SEC,
    });
    expect(out.speakers.map((s) => s.id)).toEqual(['b', 'c']);
    expect(report.removedSpeakerIds).toEqual(['a']);
    expect(report.namedSpeakersEmptied).toEqual(['b']);
  });

  it('keeps the speaker a kept speaker was merged into', () => {
    const source = fixture();
    source.speakers = [speaker('a'), speaker('b'), { ...speaker('c'), mergedInto: 'a' }];
    const { transcript: out } = trimTranscript(source, { startMs: 19 * SEC, endMs: 30 * SEC });
    expect(out.speakers.map((s) => s.id).sort()).toEqual(['a', 'c']);
  });

  it('removes a correction whole when any of its words is cut, and keeps the rest', () => {
    const source = fixture();
    const b = source.segments[1]!.words;
    source.corrections = [
      correction('straddles', [b[8]!.id, b[9]!.id]),
      correction('inside', [b[1]!.id, b[2]!.id]),
    ];
    // Window ends at 14.3 s, between the midpoints of theta (13.7 s) and iota (14.2 s)... iota stays
    // here, so cut earlier: 14.1 s drops iota (midpoint 14.2) and kappa.
    const { transcript: out, report } = trimTranscript(source, {
      startMs: 10 * SEC,
      endMs: 14_100,
    });
    expect(out.corrections.map((c) => c.id)).toEqual(['inside']);
    expect(report.correctionsRemoved).toBe(1);
    expect(out.corrections[0]?.original.startMs).toBe(0);
    expect(out.corrections[0]?.original.endMs).toBe(1 * SEC);
  });

  it('removes a hidden correction whose wider replacement was removed', () => {
    const source = fixture();
    const b = source.segments[1]!.words;
    source.corrections = [
      correction('narrow', [b[0]!.id], { state: 'superseded', supersededBy: 'wide' }),
      correction('wide', [b[0]!.id, b[9]!.id]),
    ];
    const { transcript: out } = trimTranscript(source, { startMs: 10 * SEC, endMs: 14_100 });
    expect(out.corrections).toEqual([]);
  });

  it('clips and shifts gaps and speaker overrides and drops empty ones', () => {
    const source = fixture();
    source.gaps = [
      { id: 'g1', kind: 'paused', startMs: 5 * SEC, endMs: 12 * SEC },
      { id: 'g2', kind: 'gap', startMs: 25 * SEC, endMs: 26 * SEC },
    ];
    source.speakerOverrides = [
      { id: 'o1', track: 'meeting', startMs: 8 * SEC, endMs: 11 * SEC, speakerId: 'a' },
      { id: 'o2', track: 'meeting', startMs: 20 * SEC, endMs: 21 * SEC, speakerId: 'a' },
    ];
    const { transcript: out, report } = trimTranscript(source, {
      startMs: 10 * SEC,
      endMs: 15 * SEC,
    });
    expect(out.gaps).toEqual([{ id: 'g1', kind: 'paused', startMs: 0, endMs: 2 * SEC }]);
    expect(out.speakerOverrides).toEqual([
      { id: 'o1', track: 'meeting', startMs: 0, endMs: 1 * SEC, speakerId: 'a' },
    ]);
    expect(report.overridesRemoved).toBe(1);
  });

  it('can cut everything away without throwing', () => {
    const { transcript: out } = trimTranscript(fixture(), { startMs: 40 * SEC, endMs: 50 * SEC });
    expect(out.segments).toEqual([]);
  });

  it('rejects an invalid window and does not change its input', () => {
    const source = fixture();
    const copy = structuredClone(source);
    expect(() => trimTranscript(source, { startMs: 5, endMs: 5 })).toThrow(RangeError);
    expect(() => trimTranscript(source, { startMs: -1, endMs: 5 })).toThrow(RangeError);
    expect(() => trimTranscript(source, { startMs: 1.5, endMs: 5 })).toThrow(RangeError);
    trimTranscript(source, { startMs: SEC, endMs: 12 * SEC });
    expect(source).toEqual(copy);
  });

  it('previews the same report without a result', () => {
    const source = fixture();
    const window = { startMs: 10 * SEC, endMs: 15 * SEC };
    expect(previewTranscriptTrim(source, window)).toEqual(trimTranscript(source, window).report);
  });
});

describe('trimTranscript, review regressions', () => {
  it('unwinds a whole supersession chain when its last link is cut', () => {
    const source = fixture();
    const b = source.segments[1]!.words;
    source.corrections = [
      correction('A', [b[0]!.id], { state: 'superseded', supersededBy: 'B' }),
      correction('B', [b[0]!.id, b[1]!.id], { state: 'superseded', supersededBy: 'C' }),
      correction('C', [b[0]!.id, b[1]!.id, b[9]!.id]),
    ];
    const { transcript: out } = trimTranscript(source, { startMs: 10 * SEC, endMs: 14_100 });
    expect(out.corrections).toEqual([]);
    expect(frozenWordIds(out).size).toBe(0);
    expect(shown(out)).toContain('alpha beta');
  });

  it('keeps a three-level chain whole when nothing in it is cut', () => {
    const source = fixture();
    const b = source.segments[1]!.words;
    source.corrections = [
      correction('A', [b[0]!.id], { state: 'superseded', supersededBy: 'B' }),
      correction('B', [b[0]!.id, b[1]!.id], { state: 'superseded', supersededBy: 'C' }),
      correction('C', [b[0]!.id, b[1]!.id, b[2]!.id]),
    ];
    const { transcript: out } = trimTranscript(source, { startMs: 9 * SEC, endMs: 16 * SEC });
    expect(out.corrections.map((c) => c.id)).toEqual(['A', 'B', 'C']);
    expect(frozenWordIds(out).size).toBe(3);
  });

  it('keeps a manual speaker assignment on a boundary word whose midpoint moves', () => {
    const w = [
      { id: 'x1', text: 'one', startMs: 900, endMs: 1500 },
      { id: 'x2', text: 'two', startMs: 2000, endMs: 2400 },
    ];
    const source = transcript([segment('s1', 'a', w)], [speaker('a'), speaker('b')]);
    source.speakerOverrides = [
      { id: 'o1', track: 'meeting', startMs: 1100, endMs: 1220, speakerId: 'b' },
    ];
    const { transcript: out, report } = trimTranscript(source, { startMs: 1000, endMs: 5000 });
    const shownSpeakers = resolveDisplay(out).map((s) => [s.speakerId, s.tokens[0]?.text]);
    expect(shownSpeakers).toEqual([
      ['b', 'one'],
      ['a', 'two'],
    ]);
    expect(report.attributionChanged).toBe(0);
  });

  it('counts a named speaker as emptied from effective words, not raw segments', () => {
    const w = [
      { id: 'x1', text: 'one', startMs: 900, endMs: 1500 },
      { id: 'x2', text: 'two', startMs: 3000, endMs: 3400 },
    ];
    const source = transcript([segment('s1', 'a', w)], [speaker('a'), speaker('b')]);
    source.speakers[1] = { ...speaker('b'), userNamed: true, name: 'Bo' };
    source.speakerOverrides = [
      { id: 'o1', track: 'meeting', startMs: 1100, endMs: 1220, speakerId: 'b' },
    ];
    // Cut to 2.5 s onward: the word manually given to Bo is gone, so Bo is emptied.
    expect(
      previewTranscriptTrim(source, { startMs: 2500, endMs: 5000 }).namedSpeakersEmptied,
    ).toEqual(['b']);
    // Cut to 1 s onward: Bo still owns the boundary word.
    expect(
      previewTranscriptTrim(source, { startMs: 1000, endMs: 5000 }).namedSpeakersEmptied,
    ).toEqual([]);
  });
});
