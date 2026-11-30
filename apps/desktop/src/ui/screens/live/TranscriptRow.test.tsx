import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { TranscriptSegment } from '@scrb/contracts';
import { TranscriptRow } from './TranscriptRow.tsx';

const segment: TranscriptSegment = {
  id: 's1',
  speakerId: 'sp1',
  startMs: 1000,
  endMs: 2000,
  words: [{ id: 'w1', text: 'hello', startMs: 1000, endMs: 1500, state: 'final' }],
} as TranscriptSegment;

const row = (continued: boolean) =>
  render(
    <TranscriptRow
      segment={segment}
      speakerLabel="Speaker 1"
      continued={continued}
      selectedFrom={null}
      selectedTo={null}
      cursorWord={null}
      playingMs={null}
    />,
  ).container.querySelector('[data-segment-id]') as HTMLElement;

describe('TranscriptRow', () => {
  it('marks a row that continues the same speaker, so Compact can drop the repeated name', () => {
    expect(row(true).dataset['continued']).toBe('true');
  });

  it('does not mark a row that starts a new speaker', () => {
    expect(row(false).dataset['continued']).toBeUndefined();
  });
});
