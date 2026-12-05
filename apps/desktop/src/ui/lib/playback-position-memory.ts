import type { MeetingId } from '@scrb/contracts';

const positions = new Map<MeetingId, number>();

/** Where playback of a meeting last was, so leaving it and coming back resumes there. */
export function rememberPlaybackPosition(meetingId: MeetingId, positionMs: number): void {
  if (positionMs > 0) positions.set(meetingId, positionMs);
  else positions.delete(meetingId);
}

export function rememberedPlaybackPosition(meetingId: MeetingId): number {
  return positions.get(meetingId) ?? 0;
}

/** For tests: forgets every position so one test cannot resume another's. */
export function clearPlaybackPositions(): void {
  positions.clear();
}
