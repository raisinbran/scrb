import { describe, expect, it } from 'vitest';
import type { TimelineGap } from '@scrb/contracts';
import { gapLabel, visibleTimelineGaps } from './TranscriptTab.tsx';

const gap = (
  kind: TimelineGap['kind'],
  track: TimelineGap['track'],
  startMs: number,
  endMs: number,
): TimelineGap => ({ kind, track, startMs, endMs });

describe('gapLabel', () => {
  it('names the microphone and rounds the range outward', () => {
    expect(gapLabel(gap('audioMissing', 'microphone', 683_800, 709_000))).toBe(
      'Microphone audio missing, 11:23 to 11:49',
    );
  });

  it('names the meeting audio', () => {
    expect(gapLabel(gap('audioMissing', 'meeting', 10_000, 20_000))).toBe(
      'Meeting audio missing, 00:10 to 00:20',
    );
  });

  it('is calm about a low-confidence gap', () => {
    expect(gapLabel(gap('possiblyMissing', 'meeting', 10_000, 20_000))).toBe(
      'Meeting audio may be missing, 00:10 to 00:20',
    );
  });

  it('uses a plain note for a medium whole-computer silence and stronger wording at five minutes', () => {
    expect(gapLabel(gap('possiblyMissing', 'meeting', 10_000, 50_000))).toBe(
      'No meeting sound, 00:10 to 00:50',
    );
    expect(gapLabel(gap('possiblyMissing', 'meeting', 50_000, 350_000))).toBe(
      'Meeting audio may be missing, 00:50 to 05:50',
    );
  });

  it('hides only short low-confidence meeting gaps', () => {
    const short = gap('possiblyMissing', 'meeting', 0, 29_999);
    const mild = gap('possiblyMissing', 'meeting', 0, 30_000);
    const confirmed = gap('audioMissing', 'meeting', 0, 10_000);
    expect(visibleTimelineGaps([short, mild, confirmed])).toEqual([mild, confirmed]);
  });

  it('keeps a short failed-open whole-computer gap visible', () => {
    // Recovery keeps failed opens as audioMissing, so a short one is never filtered out.
    const failedOpen = gap('audioMissing', 'meeting', 0, 2_000);
    expect(visibleTimelineGaps([failedOpen])).toEqual([failedOpen]);
  });

  it('never shows a zero-length range', () => {
    expect(gapLabel(gap('possiblyMissing', 'meeting', 150_106, 150_138))).toBe(
      'Meeting audio may be missing, 02:30 to 02:31',
    );
    expect(gapLabel(gap('audioMissing', 'meeting', 150_000, 150_000))).toBe(
      'Meeting audio missing, at 02:30',
    );
  });

  it('keeps pauses and sleep', () => {
    expect(gapLabel(gap('paused', 'both', 5_000, 9_000))).toBe('Paused, 00:05 to 00:09');
    expect(gapLabel(gap('computerAsleep', 'both', 5_000, 9_000))).toBe(
      'Computer asleep, 00:05 to 00:09',
    );
  });
});
