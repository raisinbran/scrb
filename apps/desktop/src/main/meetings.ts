import { realpath, stat } from 'node:fs/promises';
import { readdirSync } from 'node:fs';
import { sep } from 'node:path';
import {
  applySummaryUpdate,
  readSealedGaps,
  toSummaryDoc,
  MISSING_TOOLS_MESSAGE,
  NOT_ENABLED_MESSAGE,
  WORKER_FAILED_MESSAGE,
  YOU_ID,
  renameLearning,
  sealedTracks,
  type FinalPassQueue,
  type SegmentSpan,
} from '@scrb/app-core';
import {
  ContractError,
  matchesMeetingFilter,
  type BackendEvents,
  type EventName,
  type WordRange,
  type MeetingDetail,
  type MeetingFilter,
  type FinalPassProgress,
  type MeetingListItem,
  type MeetingStatus,
  type ProfileClip,
  type SummaryState,
  type SummaryItemUpdate,
  type VocabularyTerm as ContractTerm,
  type VocabularyTermPatch,
  type Speaker as ContractSpeaker,
  type TimelineGap,
  type TranscriptPage,
  type TranscriptSegment,
} from '@scrb/contracts';
import {
  activeSpeakers,
  CorrectionConflictError,
  errorFields,
  MeetingNotFoundError,
  StorageError,
  StaleRevisionError,
  resolveDisplay,
  resolveFilteredDisplay,
  countHideable,
  anyHidden,
  applyDisfluencyFilter,
  type DisfluencyOptions,
  type FilteredSegment,
  type FilteredToken,
  type DisplaySegment,
  type Library,
  meetingCachePath,
  type VocabularyTerm as VocabularyEntry,
  type MeetingMeta,
  type MeetingRow,
  type Speaker,
  type TranscriptFile,
} from '@scrb/storage';
import type { CallHandlers } from './dispatch.ts';
import { chooseClip, MAX_CLIPS } from './profile-clips.ts';

const NS_PER_MS = 1e6;
type Emit = <K extends EventName>(name: K, payload: BackendEvents[K]) => void;

const NO_HIDING: () => DisfluencyOptions = () => ({ fillers: false, repeats: false });

/**
 * Resolve inclusive visible endpoints back to the original words, never a guessed time range.
 * With hiding on, the edit covers the whole stored span between the endpoints, hidden words included.
 */
function selectedWordIds(
  t: TranscriptFile,
  range: WordRange,
  hide: DisfluencyOptions = NO_HIDING(),
): string[] {
  const displayed = resolveFilteredDisplay(t, hide).flatMap((segment) =>
    segment.tokens.map((token, index) => ({
      track: segment.track,
      token,
      leading: index === 0 ? ((segment as FilteredSegment).hiddenLeading ?? []) : [],
    })),
  );
  const start = displayed.findIndex((entry) => entry.token.wordIds[0] === range.firstWordId);
  const end = displayed.findIndex((entry) => entry.token.wordIds[0] === range.lastWordId);
  if (start < 0 || end < start) {
    throw new ContractError({
      code: 'conflict',
      message: 'Selection changed. Select the text again.',
    });
  }
  const chosen = displayed.slice(start, end + 1);
  const track = chosen[0]?.track;
  if (!track || chosen.some((entry) => entry.track !== track)) {
    throw new ContractError({ code: 'conflict', message: 'Select words on one track.' });
  }
  // Stored words the chosen tokens stand for, plus hidden fillers between them (not at the ends).
  const hiddenIds = (tokens: { wordIds: string[] }[] | undefined): string[] =>
    (tokens ?? []).flatMap((token) => token.wordIds);
  const expected = chosen.flatMap((entry, i) => [
    ...(i > 0 ? hiddenIds(entry.leading) : []),
    ...entry.token.wordIds,
    ...(i < chosen.length - 1 ? hiddenIds((entry.token as { hiddenAfter?: [] }).hiddenAfter) : []),
  ]);
  const original = t.segments
    .filter((segment) => segment.track === track)
    .flatMap((segment) => segment.words.map((word) => word.id));
  const offset = original.indexOf(expected[0] ?? '');
  if (
    offset < 0 ||
    original.slice(offset, offset + expected.length).some((id, i) => id !== expected[i])
  ) {
    throw new ContractError({
      code: 'conflict',
      message: 'Selection changed. Select the text again.',
    });
  }
  return expected;
}

function editState(t: TranscriptFile): { canUndo: boolean; canRedo: boolean } {
  return { canUndo: t.undoStack.length > 0, canRedo: t.redoStack.length > 0 };
}

/** Only persisted changes are broadcast; the UI uses the revision to notice missing events. */
export function publishEdit(
  before: TranscriptFile,
  after: TranscriptFile,
  emit?: Emit,
  hide?: DisfluencyOptions,
): void {
  if (!emit || before.revision === after.revision) return;
  const oldSegments = toTranscriptPage(before, 0, Number.MAX_SAFE_INTEGER, hide).segments;
  const fresh = toTranscriptPage(after, 0, Number.MAX_SAFE_INTEGER, hide);
  const oldById = new Map(oldSegments.map((segment) => [segment.id, segment]));
  const newIds = new Set(fresh.segments.map((segment) => segment.id));
  emit('transcriptChanged', {
    meetingId: after.meetingId,
    revision: after.revision,
    change: {
      kind: 'replace',
      removedSegmentIds: oldSegments
        .filter((segment) => !newIds.has(segment.id))
        .map((segment) => segment.id),
      segments: fresh.segments.filter(
        (segment) => JSON.stringify(oldById.get(segment.id)) !== JSON.stringify(segment),
      ),
    },
    speakers: fresh.speakers,
  });
}

/** Later edits only flag a summary that exists, so the UI is told about nothing else. */
async function publishOutdated(
  library: Library,
  before: TranscriptFile,
  after: TranscriptFile,
  emit?: Emit,
): Promise<void> {
  if (emit && before.revision !== after.revision && (await library.readSummary(after.meetingId))) {
    emit('summaryOutdated', { meetingId: after.meetingId });
  }
}

async function toTerm(library: Library, entry: VocabularyEntry): Promise<ContractTerm> {
  const snippets = await Promise.all(
    entry.contexts.slice(0, 5).map((context) => library.vocabularyContext(context)),
  );
  return {
    id: entry.id,
    term: entry.term,
    enabled: entry.enabled,
    misheard: entry.misheard,
    contexts: snippets
      .filter((snippet) => snippet !== null)
      .map((snippet) => `${snippet.before} ${entry.term} ${snippet.after}`.trim()),
    history: [
      { at: entry.createdAt, action: 'created' as const, detail: 'Remembered term' },
      ...(entry.updatedAt === entry.createdAt
        ? []
        : [{ at: entry.updatedAt, action: 'edited' as const, detail: 'Last vocabulary update' }]),
    ],
  };
}

type MeetingFacts = MeetingRow | MeetingMeta;

/** Statuses correspond directly to the persisted meeting states. */
function toContractStatus(status: MeetingFacts['status']): MeetingStatus {
  return status;
}

const SAFE_TRANSCRIPTION_FAILURES = new Set([
  MISSING_TOOLS_MESSAGE,
  WORKER_FAILED_MESSAGE,
  NOT_ENABLED_MESSAGE,
]);

function safeTranscriptionFailure(message: string | null | undefined): string {
  return message && SAFE_TRANSCRIPTION_FAILURES.has(message) ? message : WORKER_FAILED_MESSAGE;
}

function hasSavedAudio(library: Library, meeting: MeetingMeta): boolean {
  if (meeting.audioDeletedAt !== null) return false;
  const paths = library.meetingPaths(meeting.id);
  return [paths.audioMicrophone, paths.audioMeeting].some((dir) => {
    try {
      return readdirSync(dir).some((file) => file.endsWith('.opus') || file.endsWith('.opus.part'));
    } catch {
      return false;
    }
  });
}

/** The real state from `summary.json`; `generating` comes from the running job. */
export async function readSummaryState(
  library: Library,
  meetingId: string,
  isRunning: (meetingId: string) => boolean = () => false,
): Promise<SummaryState> {
  try {
    return toSummaryDoc(meetingId, await library.readSummary(meetingId), isRunning(meetingId))
      .state;
  } catch (error) {
    library.logger.log('warn', 'summary-state-unreadable', errorFields(error));
    return isRunning(meetingId) ? 'generating' : 'notGenerated';
  }
}

export const UNKNOWN_SPEAKER = 'Unknown';

/** Engine lines and the time spans a saved link may point at, from the corrected transcript. */
export function toEngineTranscript(transcript: TranscriptFile): {
  engine: { lines: Array<{ startSec: number; speaker: string; text: string }> };
  spans: SegmentSpan[];
} {
  const names = new Map(
    activeSpeakers(transcript).map((speaker) => [speaker.id, speaker.name ?? speaker.label]),
  );
  const rows = resolveDisplay(transcript)
    .filter((segment) => segment.tokens.length > 0)
    .map((segment) => ({
      startMs: segment.tokens[0]?.startMs ?? 0,
      endMs: segment.tokens.at(-1)?.endMs ?? 0,
      speaker: names.get(segment.speakerId) ?? UNKNOWN_SPEAKER,
      text: segment.tokens.map((token) => token.text).join(' '),
    }))
    .sort((a, b) => a.startMs - b.startMs);
  return {
    engine: {
      lines: rows.map((row) => ({
        startSec: row.startMs / 1000,
        speaker: row.speaker,
        text: row.text,
      })),
    },
    spans: rows.map(({ startMs, endMs }) => ({ startMs, endMs })),
  };
}

function toListItem(
  meeting: MeetingFacts,
  summaryState: SummaryState = 'notGenerated',
  speakerCount = 0,
  progress?: FinalPassProgress,
): MeetingListItem {
  return {
    id: meeting.id,
    title: meeting.title,
    startedAt: meeting.date,
    durationMs: meeting.durationMs,
    origin: meeting.source,
    status: toContractStatus(meeting.status),
    summaryState,
    speakerCount,
    ...(progress && meeting.status === 'finalPassRunning'
      ? {
          finalPassProgress: {
            meetingId: progress.meetingId,
            stage: progress.stage,
            fraction: progress.fraction,
            startedAt: progress.startedAt,
          },
        }
      : {}),
  };
}

// Listing meetings would otherwise parse every whole transcript on each call. Transcript saves
// replace the file atomically, so its inode, size and modification time identify one version.
const speakerCounts = new WeakMap<Library, Map<string, { version: string; count: number }>>();

async function readSpeakerCount(library: Library, meetingId: string): Promise<number> {
  try {
    let cache = speakerCounts.get(library);
    if (!cache) speakerCounts.set(library, (cache = new Map()));
    const file = await stat(library.meetingPaths(meetingId).transcript, { bigint: true }).catch(
      () => null,
    );
    const version = file && `${file.ino}:${file.size}:${file.mtimeNs}`;
    const cached = cache.get(meetingId);
    if (version && cached?.version === version) return cached.count;
    const count = activeSpeakers(await library.readTranscript(meetingId)).length;
    if (version) cache.set(meetingId, { version, count });
    else cache.delete(meetingId);
    return count;
  } catch (error) {
    library.logger.log('warn', 'meeting-speakers-unreadable', {
      meetingId,
      ...errorFields(error),
    });
    return 0;
  }
}

/** Reads a meeting's real facts, turning a missing one into the error the contract names. */
export async function requireMeeting(library: Library, meetingId: string): Promise<MeetingMeta> {
  try {
    return await library.getMeeting(meetingId);
  } catch (error) {
    if (error instanceof MeetingNotFoundError) {
      throw new ContractError({ code: 'notFound', message: 'That meeting no longer exists.' });
    }
    throw error;
  }
}

export function timelineGaps(library: Library, meeting: MeetingMeta): TimelineGap[] {
  try {
    const { audio } = library.meetingPaths(meeting.id);
    return readSealedGaps(audio, meeting.durationMs * NS_PER_MS).map((gap) => ({
      kind: gap.kind,
      track: gap.track,
      startMs: Math.round(gap.startNs / NS_PER_MS),
      endMs: Math.round(gap.endNs / NS_PER_MS),
    }));
  } catch (error) {
    // Damaged gap records must not stop the user opening the meeting and its audio.
    library.logger.log('warn', 'meeting-gaps-unreadable', {
      meetingId: meeting.id,
      ...errorFields(error),
    });
    return [];
  }
}

async function toDetail(
  library: Library,
  meeting: MeetingMeta,
  summaryState: SummaryState,
): Promise<MeetingDetail> {
  return {
    ...toListItem(meeting, summaryState, await readSpeakerCount(library, meeting.id)),
    gaps: timelineGaps(library, meeting),
    hasAudio: hasSavedAudio(library, meeting),
    ...(meeting.status === 'transcriptionFailed' && {
      transcriptionFailure: safeTranscriptionFailure(meeting.transcriptionFailure),
    }),
    ...(meeting.status === 'recovered' && { recoveredEndMs: meeting.durationMs }),
  };
}

function toContractSegment(segment: DisplaySegment): TranscriptSegment {
  return {
    id: segment.id,
    speakerId: segment.speakerId,
    track: segment.track,
    startMs: segment.tokens[0]?.startMs ?? 0,
    endMs: segment.tokens.at(-1)?.endMs ?? 0,
    words: segment.tokens.map((token) => ({
      id: token.wordIds[0] ?? '',
      text: token.text,
      startMs: (token as Partial<FilteredToken>).highlightStartMs ?? token.startMs,
      endMs: token.endMs,
      state: token.correctionId ? 'corrected' : segment.pass === 'final' ? 'final' : 'provisional',
      correctionId: token.correctionId,
    })),
  };
}

function toContractSpeaker(speaker: Speaker): ContractSpeaker {
  return {
    id: speaker.id,
    label: speaker.name ?? speaker.label,
    kind: speaker.id === YOU_ID ? 'you' : speaker.name ? 'named' : 'unknown',
    profileId: speaker.profileId,
    ...(speaker.needsManualResolution === true ? { needsManualResolution: true } : {}),
  };
}

function toTranscriptPage(
  transcript: TranscriptFile,
  offset: number,
  limit: number,
  hide?: DisfluencyOptions,
): TranscriptPage {
  const raw = resolveDisplay(transcript);
  const display = anyHidden(hide) ? applyDisfluencyFilter(raw, hide) : null;
  const shown = display?.segments ?? raw;
  const hideable = countHideable(raw);
  return {
    meetingId: transcript.meetingId,
    revision: transcript.revision,
    totalSegments: shown.length,
    totalWords: shown.reduce((sum, segment) => sum + segment.tokens.length, 0),
    segments: shown.slice(offset, offset + limit).map(toContractSegment),
    speakers: activeSpeakers(transcript).map(toContractSpeaker),
    hiddenCounts: display?.counts ?? { fillers: 0, repeats: 0 },
    hideableCounts: hideable,
  };
}

// The contract has no overlap code, so the UI recognises this exact message (see docs/handoffs).
const OVERLAP_MESSAGE = 'These words overlap other speech.';
const isOverlapRefusal = (error: CorrectionConflictError) =>
  error.message === 'The selected words overlap other speech.';
const overlapError = () => new ContractError({ code: 'conflict', message: OVERLAP_MESSAGE });

/** Real meetings for the Recordings screen. A meeting not in the library is `notFound`. */
export function createMeetingHandlers(
  library: Library,
  emit?: Emit,
  openPath?: (path: string) => Promise<string>,
  finalPasses: FinalPassQueue | null = null,
  summaryRunning: (meetingId: string) => boolean = () => false,
  hideWords: () => DisfluencyOptions = NO_HIDING,
): CallHandlers {
  const retrying = new Set<string>();
  const itemOf = async (meeting: MeetingFacts): Promise<MeetingListItem> => {
    const [summaryState, speakerCount] = await Promise.all([
      readSummaryState(library, meeting.id, summaryRunning),
      readSpeakerCount(library, meeting.id),
    ]);
    return toListItem(
      meeting,
      summaryState,
      speakerCount,
      finalPasses?.currentProgress?.(meeting.id),
    );
  };
  return {
    listMeetings: async (request) => {
      const { filter = {} } = request as { filter?: MeetingFilter };
      const items = await Promise.all(library.listMeetings().map(itemOf));
      return items.filter((item) => matchesMeetingFilter(item, filter));
    },
    getMeeting: async (request) => {
      const { meetingId } = request as { meetingId: string };
      const meeting = await requireMeeting(library, meetingId);
      return toDetail(library, meeting, await readSummaryState(library, meetingId, summaryRunning));
    },
    updateMeeting: async (request) => {
      const { meetingId, title, startedAt } = request as {
        meetingId: string;
        title?: string;
        startedAt?: string;
      };
      const meeting = await requireMeeting(library, meetingId);
      const trimmed = title?.trim();
      if (title !== undefined && !trimmed) {
        throw new ContractError({
          code: 'invalidRequest',
          message: 'A meeting title cannot be empty.',
        });
      }
      // Only the saved title and date change. The folder and audio files keep their names.
      const changes = {
        ...(trimmed !== undefined && trimmed !== meeting.title && { title: trimmed }),
        ...(startedAt !== undefined && startedAt !== meeting.date && { date: startedAt }),
      };
      const updated =
        Object.keys(changes).length > 0 ? await library.updateMeeting(meetingId, changes) : meeting;
      const item = await itemOf(updated);
      if (updated !== meeting) emit?.('meetingChanged', item);
      return toDetail(library, updated, item.summaryState);
    },
    retryFinalPass: async (request) => {
      const { meetingId } = request as { meetingId: string };
      const meeting = await requireMeeting(library, meetingId);
      // The status check alone lets a double click queue the pass twice.
      if (
        retrying.has(meetingId) ||
        // Ready is set before optional speaker matching ends, so the status alone is not enough.
        finalPasses?.isBusy?.(meetingId) ||
        (meeting.status !== 'transcriptionFailed' &&
          meeting.status !== 'ready' &&
          meeting.status !== 'recovered') ||
        !hasSavedAudio(library, meeting)
      ) {
        throw new ContractError({
          code: 'conflict',
          message: 'Only a finished or failed meeting with saved audio can be re-processed.',
        });
      }
      if (!finalPasses) {
        throw new ContractError({
          code: 'notImplemented',
          message: 'Transcription is not configured.',
        });
      }
      try {
        if (sealedTracks(library.meetingPaths(meetingId).audio).length === 0) {
          throw new Error('No readable sealed tracks');
        }
      } catch {
        throw new ContractError({
          code: 'conflict',
          message: 'This meeting has no readable sealed audio.',
        });
      }
      retrying.add(meetingId);
      try {
        await library.updateMeeting(meetingId, {
          status: 'finalPassRunning',
          transcriptionFailure: null,
          statusBeforeReprocess: meeting.status === 'transcriptionFailed' ? null : meeting.status,
        });
        emit?.('meetingChanged', await itemOf(await requireMeeting(library, meetingId)));
        finalPasses.enqueue(meetingId);
      } finally {
        retrying.delete(meetingId);
      }
    },
    getTranscript: async (request) => {
      const { meetingId, offset, limit } = request as {
        meetingId: string;
        offset: number;
        limit: number;
      };
      const meeting = await requireMeeting(library, meetingId);
      if (meeting.status === 'transcriptionFailed') {
        throw new ContractError({
          code: 'internal',
          message: safeTranscriptionFailure(meeting.transcriptionFailure),
        });
      }
      return toTranscriptPage(await library.readTranscript(meetingId), offset, limit, hideWords());
    },
    getUndoState: async (request) => {
      const { meetingId } = request as { meetingId: string };
      await requireMeeting(library, meetingId);
      return editState(await library.readTranscript(meetingId));
    },
    applyCorrection: async (request) => {
      const { meetingId, range, text, remember, applyToAll } = request as {
        meetingId: string;
        range: WordRange;
        text: string;
        remember: boolean;
        applyToAll?: boolean;
      };
      await requireMeeting(library, meetingId);
      const before = await library.readTranscript(meetingId);
      try {
        const after = await library.applyCorrection(meetingId, {
          wordIds: selectedWordIds(before, range, hideWords()),
          replacement: text,
          remember,
          applyToAll: applyToAll === true,
        });
        publishEdit(before, after, emit, hideWords());
        await publishOutdated(library, before, after, emit);
        return editState(after);
      } catch (error) {
        if (error instanceof CorrectionConflictError) {
          throw new ContractError({
            code: 'conflict',
            message: 'Selection changed. Select the text again.',
          });
        }
        throw error;
      }
    },
    splitSpeaker: async (request) => {
      const { meetingId, range, newLabel } = request as {
        meetingId: string;
        range: WordRange;
        newLabel: string;
      };
      const meeting = await requireMeeting(library, meetingId);
      if (meeting.status !== 'ready') {
        throw new ContractError({
          code: 'conflict',
          message: 'Wait for the final transcript before splitting a speaker.',
        });
      }
      const before = await library.readTranscript(meetingId);
      try {
        const after = await library.splitSpeaker(
          meetingId,
          selectedWordIds(before, range, hideWords()),
          newLabel,
          before.revision,
        );
        const speaker = after.speakers.at(-1);
        if (!speaker) throw new Error('Split did not create a speaker');
        publishEdit(before, after, emit, hideWords());
        await publishOutdated(library, before, after, emit);
        return { speakerId: speaker.id };
      } catch (error) {
        if (error instanceof CorrectionConflictError && isOverlapRefusal(error)) {
          throw overlapError();
        }
        if (error instanceof CorrectionConflictError || error instanceof StaleRevisionError) {
          throw new ContractError({ code: 'conflict', message: 'The selected text changed.' });
        }
        throw error;
      }
    },
    reassignSpeaker: async (request) => {
      const { meetingId, range, speakerId } = request as {
        meetingId: string;
        range: WordRange;
        speakerId: string;
      };
      await requireMeeting(library, meetingId);
      const before = await library.readTranscript(meetingId);
      try {
        const after = await library.reassignSpeaker(
          meetingId,
          selectedWordIds(before, range, hideWords()),
          speakerId,
        );
        publishEdit(before, after, emit, hideWords());
        await publishOutdated(library, before, after, emit);
        return editState(after);
      } catch (error) {
        if (error instanceof CorrectionConflictError && isOverlapRefusal(error)) {
          throw overlapError();
        }
        if (error instanceof CorrectionConflictError) {
          throw new ContractError({
            code: 'conflict',
            message: 'The selected speaker or text changed.',
          });
        }
        throw error;
      }
    },
    undo: async (request) => {
      const { meetingId } = request as { meetingId: string };
      await requireMeeting(library, meetingId);
      const before = await library.readTranscript(meetingId);
      const after = await library.undo(meetingId);
      publishEdit(before, after, emit, hideWords());
      await publishOutdated(library, before, after, emit);
      return editState(after);
    },
    redo: async (request) => {
      const { meetingId } = request as { meetingId: string };
      await requireMeeting(library, meetingId);
      const before = await library.readTranscript(meetingId);
      const after = await library.redo(meetingId);
      publishEdit(before, after, emit, hideWords());
      await publishOutdated(library, before, after, emit);
      return editState(after);
    },
    listSpeakerSuggestions: async (request) => {
      const { meetingId } = request as { meetingId?: string };
      if (meetingId) await requireMeeting(library, meetingId);
      return library.listSuggestions(meetingId);
    },
    answerSpeakerSuggestion: async (request) => {
      const { meetingId, speakerId, profileId, accepted } = request as {
        meetingId: string;
        speakerId: string;
        profileId: string;
        accepted: boolean;
      };
      await requireMeeting(library, meetingId);
      const stale = new ContractError({ code: 'conflict', message: 'That suggestion changed.' });
      if (!accepted) {
        // Declining twice (a double click) is a no-op, not an error.
        if (!(await library.declineSuggestion(meetingId, speakerId, profileId))) throw stale;
        return;
      }
      if (!(await library.hasSuggestion(meetingId, speakerId, profileId))) throw stale;
      const profile = library.voiceProfiles.get(profileId);
      if (!profile?.name) throw stale;
      const before = await library.readTranscript(meetingId);
      try {
        const after = await library.renameSpeaker(
          meetingId,
          speakerId,
          profile.name,
          renameLearning({ acceptProfileId: profileId }),
        );
        publishEdit(before, after, emit, hideWords());
        await publishOutdated(library, before, after, emit);
      } catch (error) {
        if (error instanceof CorrectionConflictError) throw stale;
        throw error;
      }
    },
    getProfileClips: async (request) => {
      const { profileId } = request as { profileId: string };
      const profile = library.voiceProfiles.get(profileId);
      if (!profile) {
        throw new ContractError({
          code: 'notFound',
          message: 'That voice profile no longer exists.',
        });
      }
      const linked = new Set(profile.meetingIds);
      const rows = library
        .listMeetings()
        .filter((row) => linked.has(row.id))
        .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.id < b.id ? -1 : 1));
      const clips: ProfileClip[] = [];
      for (const meeting of rows) {
        if (clips.length >= MAX_CLIPS) break;
        try {
          const meta = await requireMeeting(library, meeting.id);
          if (!hasSavedAudio(library, meta)) continue;
          const page = toTranscriptPage(
            await library.readTranscript(meeting.id),
            0,
            Number.MAX_SAFE_INTEGER,
          );
          const choice = chooseClip(
            profileId,
            page.segments,
            page.speakers,
            timelineGaps(library, meta),
          );
          if (choice) {
            clips.push({
              meetingId: meeting.id,
              meetingTitle: meeting.title,
              date: meeting.date,
              ...choice,
            });
          }
        } catch {
          // A meeting that cannot be read simply contributes no passage.
        }
      }
      return { clips };
    },
    getProfileUndoState: async () => library.voiceProfiles.undoState(),
    undoProfileChange: async () => {
      try {
        return library.voiceProfiles.undo();
      } catch (error) {
        if (error instanceof StorageError && error.code === 'PROFILE_CHANGED') {
          throw new ContractError({
            code: 'conflict',
            message: 'Profiles changed since this edit.',
          });
        }
        throw error;
      }
    },
    redoProfileChange: async () => {
      try {
        return library.voiceProfiles.redo();
      } catch (error) {
        if (error instanceof StorageError && error.code === 'PROFILE_CHANGED') {
          throw new ContractError({
            code: 'conflict',
            message: 'Profiles changed since this edit.',
          });
        }
        throw error;
      }
    },
    listProfiles: async () => {
      const dates = new Map(library.listMeetings().map((row) => [row.id, row.date]));
      return library.voiceProfiles.list().map((profile) => ({
        id: profile.id,
        name: profile.name,
        meetingCount: profile.meetingIds.length,
        lastHeardAt:
          profile.meetingIds
            .map((id) => dates.get(id))
            .filter((date): date is string => date !== undefined)
            .sort()
            .at(-1) ?? profile.updatedAt,
      }));
    },
    renameSpeaker: async (request) => {
      const { target, name } = request as {
        target:
          | { kind: 'profile'; profileId: string }
          | { kind: 'meetingSpeaker'; meetingId: string; speakerId: string };
        name: string;
      };
      if (target.kind === 'profile') {
        if (!library.voiceProfiles.get(target.profileId)) {
          throw new ContractError({
            code: 'notFound',
            message: 'That voice profile no longer exists.',
          });
        }
        library.voiceProfiles.rename(target.profileId, name);
        return;
      }
      await requireMeeting(library, target.meetingId);
      const before = await library.readTranscript(target.meetingId);
      try {
        const after = await library.renameSpeaker(
          target.meetingId,
          target.speakerId,
          name,
          renameLearning(),
        );
        publishEdit(before, after, emit, hideWords());
        await publishOutdated(library, before, after, emit);
      } catch (error) {
        if (error instanceof CorrectionConflictError) {
          throw new ContractError({ code: 'conflict', message: 'That speaker no longer exists.' });
        }
        throw error;
      }
    },
    mergeSpeakers: async (request) => {
      const merge = request as
        | { kind: 'profiles'; from: string; into: string }
        | { kind: 'meetingSpeakers'; meetingId: string; from: string; into: string };
      if (merge.kind === 'profiles') {
        const first = library.voiceProfiles.get(merge.from);
        const second = library.voiceProfiles.get(merge.into);
        if (!first || !second) {
          throw new ContractError({
            code: 'notFound',
            message: 'A voice profile no longer exists.',
          });
        }
        if (first.modelId !== second.modelId || merge.from === merge.into) {
          throw new ContractError({
            code: 'conflict',
            message: 'Those profiles cannot be merged.',
          });
        }
        library.voiceProfiles.merge(merge.from, merge.into);
        return;
      }
      await requireMeeting(library, merge.meetingId);
      const before = await library.readTranscript(merge.meetingId);
      try {
        const after = await library.mergeSpeakers(merge.meetingId, merge.from, merge.into);
        publishEdit(before, after, emit, hideWords());
        await publishOutdated(library, before, after, emit);
      } catch (error) {
        if (error instanceof CorrectionConflictError) {
          throw new ContractError({
            code: 'conflict',
            message: 'Those speakers cannot be merged.',
          });
        }
        throw error;
      }
    },
    deleteProfile: async (request) => {
      const { profileId } = request as { profileId: string };
      if (!library.voiceProfiles.get(profileId)) {
        throw new ContractError({
          code: 'notFound',
          message: 'That voice profile no longer exists.',
        });
      }
      try {
        const changes = await library.deleteVoiceProfile(profileId);
        for (const { before, after } of changes) {
          publishEdit(before, after, emit, hideWords());
        }
      } catch (error) {
        if (error instanceof StorageError && error.code === 'PROFILE_BUSY') {
          throw new ContractError({ code: 'conflict', message: error.message });
        }
        throw error;
      }
    },
    listVocabularySuggestions: async () => {
      const { suggestions } = await library.listVocabularySuggestions();
      return suggestions.map((s) => ({
        id: s.correctionId,
        term: s.term,
        misheard: s.misheard,
        correctionCount: s.correctionCount,
        meetingCount: s.meetingCount,
      }));
    },
    answerVocabularySuggestion: async (request) => {
      const { id, accepted } = request as { id: string; accepted: boolean };
      // The id is only a lookup key; the current suggestion decides what is acted on.
      const { suggestions } = await library.listVocabularySuggestions();
      const suggestion = suggestions.find((s) => s.correctionId === id);
      if (suggestion === undefined) {
        throw new ContractError({ code: 'conflict', message: 'That suggestion changed.' });
      }
      if (!accepted) {
        library.dismissVocabularySuggestion(suggestion.term);
        return;
      }
      try {
        await library.acceptVocabularySuggestion(suggestion.meetingId, suggestion.correctionId);
      } catch (error) {
        if (error instanceof CorrectionConflictError || error instanceof StaleRevisionError) {
          throw new ContractError({ code: 'conflict', message: 'That suggestion changed.' });
        }
        throw error;
      }
    },
    getVocabularyUndoState: async () => library.vocabulary.undoState(),
    undoVocabulary: async () => {
      try {
        return library.vocabulary.undo();
      } catch (error) {
        if (error instanceof StorageError && error.code === 'VOCABULARY_CHANGED') {
          throw new ContractError({
            code: 'conflict',
            message: 'Vocabulary changed since this edit.',
          });
        }
        throw error;
      }
    },
    redoVocabulary: async () => {
      try {
        return library.vocabulary.redo();
      } catch (error) {
        if (error instanceof StorageError && error.code === 'VOCABULARY_CHANGED') {
          throw new ContractError({
            code: 'conflict',
            message: 'Vocabulary changed since this edit.',
          });
        }
        throw error;
      }
    },
    listTerms: async () =>
      Promise.all(library.vocabulary.list().map((entry) => toTerm(library, entry))),
    updateTerm: async (request) => {
      const { id, patch } = request as { id: string; patch: VocabularyTermPatch };
      if (!library.vocabulary.get(id)) {
        throw new ContractError({ code: 'notFound', message: 'That term no longer exists.' });
      }
      try {
        library.vocabulary.update(id, patch);
      } catch (error) {
        if (/UNIQUE constraint/.test(String(error))) {
          throw new ContractError({ code: 'conflict', message: 'That term is already listed.' });
        }
        throw error;
      }
      return toTerm(library, library.vocabulary.get(id)!);
    },
    deleteTerm: async (request) => {
      const { id } = request as { id: string };
      if (!library.vocabulary.get(id)) {
        throw new ContractError({ code: 'notFound', message: 'That term no longer exists.' });
      }
      library.vocabulary.delete(id);
    },
    searchMeetings: async (request) => {
      const { query, filter } = request as { query: string; filter?: MeetingFilter };
      // Storage UTC-date prefiltering would discard meetings on a local midnight boundary.
      const found = await library.search(query, { hitsPerMeeting: 5, hide: hideWords() });
      const items = await Promise.all(
        found.results.map(async (result) => ({ result, item: await itemOf(result.meeting) })),
      );
      return items
        .filter(({ item }) => matchesMeetingFilter(item, filter))
        .map(({ result, item }) => ({
          meeting: item,
          matches: [
            ...(result.matchedIn.includes('title or date')
              ? [{ segmentId: null, startMs: null, snippet: null }]
              : []),
            ...result.hits.map((hit) => ({
              segmentId: hit.segmentId,
              startMs: hit.startMs,
              snippet: hit.snippet,
            })),
          ],
        }));
    },
    openMeetingFolder: async (request) => {
      const { meetingId, folder } = request as {
        meetingId: string;
        folder: 'meeting' | 'audio' | 'exports';
      };
      await requireMeeting(library, meetingId);
      if (!openPath)
        throw new ContractError({
          code: 'notImplemented',
          message: 'Open folder is unavailable in this build.',
        });
      const paths = library.meetingPaths(meetingId);
      const requested =
        folder === 'meeting' ? paths.folder : folder === 'audio' ? paths.audio : paths.exports;
      const root = await realpath(library.paths.root);
      const actual = await realpath(requested).catch(() => {
        throw new ContractError({ code: 'notFound', message: 'That meeting folder is missing.' });
      });
      if (!actual.startsWith(root + sep)) {
        throw new ContractError({
          code: 'permissionDenied',
          message: 'Folder access was refused.',
        });
      }
      const failure = await openPath(actual);
      if (failure)
        throw new ContractError({
          code: 'internal',
          message: 'The file manager could not open that folder.',
        });
    },
    openLogsFolder: async () => {
      if (!openPath)
        throw new ContractError({
          code: 'notImplemented',
          message: 'Open folder is unavailable in this build.',
        });
      const actual = await realpath(library.paths.logs);
      const root = await realpath(library.paths.root);
      if (!actual.startsWith(root + sep)) {
        throw new ContractError({
          code: 'permissionDenied',
          message: 'Folder access was refused.',
        });
      }
      const failure = await openPath(actual);
      if (failure)
        throw new ContractError({
          code: 'internal',
          message: 'The file manager could not open the logs.',
        });
    },
    getSummary: async (request) => {
      const { meetingId } = request as { meetingId: string };
      await requireMeeting(library, meetingId);
      return toSummaryDoc(meetingId, await library.readSummary(meetingId));
    },
    updateSummaryItem: async (request) => {
      const { meetingId, update } = request as {
        meetingId: string;
        update: SummaryItemUpdate;
      };
      await requireMeeting(library, meetingId);
      try {
        const { spans } = toEngineTranscript(await library.readTranscript(meetingId));
        const doc = await library.updateSummary(meetingId, (current) =>
          applySummaryUpdate(current, update, spans),
        );
        emit?.('meetingChanged', await itemOf(await requireMeeting(library, meetingId)));
        return toSummaryDoc(meetingId, doc);
      } catch (error) {
        if (error instanceof StorageError && error.code === 'NO_SUMMARY') {
          throw new ContractError({
            code: 'notFound',
            message: 'Generate a summary before editing.',
          });
        }
        throw error;
      }
    },
    deleteMeeting: async (request) => {
      const { meetingId, removeLearnedData } = request as {
        meetingId: string;
        removeLearnedData?: boolean;
      };
      await requireMeeting(library, meetingId);
      try {
        const result = await library.deleteMeeting(meetingId, false, removeLearnedData === true);
        for (const { before, after } of result.learned?.transcriptChanges ?? []) {
          publishEdit(before, after, emit, hideWords());
        }
        const cache = meetingCachePath(library.paths, meetingId);
        const prefix = `${library.paths.index}.upgrade-`;
        const names: string[] = result.remaining.map((left) =>
          left === cache
            ? 'Temporary files'
            : left.startsWith(prefix)
              ? 'Index recovery copy'
              : 'Meeting files',
        );
        if (result.learned && result.learned.profilesFailed > 0) {
          names.push('Voice profiles that could not be removed');
        }
        const summary = {
          verified: result.ok && !(result.learned && result.learned.profilesFailed > 0),
          remaining: [...new Set(names)],
        };
        return result.learned
          ? {
              ...summary,
              learnedDataRemoved: {
                profiles: result.learned.profiles,
                terms: result.learned.terms,
              },
            }
          : summary;
      } catch (error) {
        if (error instanceof StorageError && error.code === 'ACTIVE_MEETING') {
          throw new ContractError({ code: 'conflict', message: error.message });
        }
        throw error;
      }
    },
  };
}
