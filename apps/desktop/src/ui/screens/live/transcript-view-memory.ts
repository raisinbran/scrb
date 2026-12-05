import type { MeetingId } from '@scrb/contracts';

/**
 * Where the reader was in a transcript: the row at the top of the view, how far into it, and
 * whether the view was following the live text. Rows are kept by index and id because the text
 * above the view may not be loaded again yet when the screen comes back.
 */
export interface SavedTranscriptView {
  following: boolean;
  index: number;
  id: string | null;
  offsetPx: number;
}

export const FRESH_VIEW: SavedTranscriptView = {
  following: true,
  index: 0,
  id: null,
  offsetPx: 0,
};

const views = new Map<MeetingId, SavedTranscriptView>();

export function saveTranscriptView(meetingId: MeetingId, view: SavedTranscriptView): void {
  views.set(meetingId, view);
}

export function savedTranscriptView(meetingId: MeetingId): SavedTranscriptView {
  return views.get(meetingId) ?? FRESH_VIEW;
}

/** For tests: forgets every saved view so one test cannot restore another's position. */
export function clearTranscriptViews(): void {
  views.clear();
}
