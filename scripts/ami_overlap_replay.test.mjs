import { describe, expect, it } from 'vitest';
import { replayWords, wordsFromXml } from './research/ami_overlap_replay.mts';

function words(track, speakerId, starts) {
  return starts.map((startMs, index) => ({
    text: `invented${index}`,
    startMs,
    endMs: startMs + 400,
    confidence: 1,
    track,
    speakerId,
  }));
}

describe('AMI overlap replay helpers', () => {
  it('reads timed words without exposing source text in replay metrics', () => {
    const parsed = wordsFromXml(
      '<nite:root><w nite:id="x" starttime="1.25" endtime="1.6"> invented &amp; safe </w></nite:root>',
      'meeting',
      'participant-A',
    );
    expect(parsed).toMatchObject([{ text: 'invented & safe', startMs: 1250, endMs: 1600 }]);
  });

  it('uses production turn builders and cuts a valid cross-track overlap while preserving each track', () => {
    const replay = replayWords([
      ...words(
        'mic',
        'you',
        [
          0, 500, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500, 5000, 5500, 6000, 6500, 7000,
          7500,
        ],
      ),
      ...words('meeting', 'participant-A', [5000]),
    ]);
    expect(replay.metrics.beforeRows).toBe(2);
    expect(replay.metrics.afterRows).toBe(3);
    expect(replay.metrics.interjectionCuts).toBe(1);
    expect(replay.metrics.integrityByTrack).toEqual({
      meeting: { lost: 0, duplicated: 0, reordered: 0 },
      mic: { lost: 0, duplicated: 0, reordered: 0 },
    });
  });

  it('classifies short-piece, long-interjection, and window skips with invented timing', () => {
    const shortPiece = replayWords([
      ...words('mic', 'you', [0, 500, 1000, 1500, 2000, 2500, 3000, 3500]),
      ...words('meeting', 'participant-A', [1000]),
    ]);
    expect(shortPiece.metrics.skippedPieceSize).toBe(1);

    const longInterjection = replayWords([
      ...words(
        'mic',
        'you',
        [
          0, 500, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500, 5000, 5500, 6000, 6500, 7000,
          7500, 8000,
        ],
      ),
      ...words(
        'meeting',
        'participant-A',
        Array.from({ length: 23 }, (_, index) => 5000 + index * 500),
      ),
    ]);
    expect(longInterjection.metrics.skippedLongerThanLimit).toBe(1);

    const outsideWindow = replayWords([
      {
        text: 'invented-a',
        startMs: 0,
        endMs: 8000,
        confidence: 1,
        track: 'mic',
        speakerId: 'you',
      },
      {
        text: 'invented-b',
        startMs: 9500,
        endMs: 9900,
        confidence: 1,
        track: 'mic',
        speakerId: 'you',
      },
      ...words('meeting', 'participant-A', [5000]),
    ]);
    expect(outsideWindow.metrics.skippedWindow).toBe(1);
  });
});
