import {
  ContractError,
  type PerformanceCheckSummary,
  matchesMeetingFilter,
  isValidRequest,
  type AppSettings,
  type AudioCheckStatus,
  type Backend,
  type BackendCalls,
  type BackendEvents,
  type CallName,
  type ChatNotes,
  type NotesFormat,
  type NotesLayout,
  type NotesPrompt,
  type DeleteResult,
  type EventName,
  type FinalPassProgress,
  type ActiveImport,
  type ImportFailureReason,
  type ImportStage,
  type ConfirmedPauseSpan,
  type MeetingDetail,
  type MeetingListItem,
  type MeetingSummaryDoc,
  type ModelDownloadProgress,
  type ModelInfo,
  type ModelRole,
  type PickedAudioFile,
  type RecordingHealth,
  type RecordingState,
  type SearchMatch,
  type SettingsPatch,
  type ProfileClip,
  type Speaker,
  type SummaryItemUpdate,
  type SummaryLength,
  type SummaryStage,
  type TranscriptSegment,
  type TranscriptionLag,
  type VocabularySuggestion,
  type VocabularyTerm,
  type VoiceProfile,
  type WordRange,
} from '@scrb/contracts';
import { initialsOf, notesParts, PICKED, readReplies, withoutLine } from './chat-notes.ts';
import {
  APP_INFO,
  DEFAULT_SETTINGS,
  INPUT_DEVICES,
  LICENSES,
  LONG_MEETING_ID,
  MEETING_APPS,
  MODELS,
  MODEL_UPDATES,
  REQUIRED_MODELS,
  VOCABULARY_SUGGESTIONS,
  VOCABULARY_TERMS,
  VOICE_PROFILES,
  createLibrary,
  createSummary,
} from './fixtures.ts';
import {
  correctWordRange,
  finalizeProvisionalWords,
  reassignWordRange,
  selectionOverlapsOtherSpeech,
  type TranscriptEdit,
} from './corrections.ts';
import { createPrng } from './prng.ts';
import { SCRIPT, type ScriptStep } from './scripted-meeting.ts';
import {
  MOCK_SPEAKERS,
  generateSegment,
  generateTranscript,
  withWordStates,
} from './transcript.ts';
import { hideWords, withDisfluencies } from './hide-words.ts';
import { readStored, writeStored } from '../lib/stored-value.ts';
import { isListedState } from '../lib/us-states.ts';

const SETTINGS_KEY = 'scrb.mock.settings';
const LONG_MEETING_WORDS = 80_000;
const SHORT_MEETING_WORDS = 8_000;
const FULL_DISK_BYTES = 180_000_000_000;
const METER_INTERVAL_MS = 120;
/** How many of the newest live segments stay provisional before the live pass confirms them. */
const PROVISIONAL_SEGMENTS = 4;
const IMPORT_STEP_MS = 600;
const SUMMARY_STEP_MS = 600;
const PLAYBACK_STEP_MS = 250;
const SLOW_DELETE_MS = 1500;
const MAX_SEARCH_MATCHES = 5;
const PICKED_FILE: Omit<PickedAudioFile, 'fileToken'> = {
  fileName: 'Client interview.m4a',
  sizeBytes: 42_000_000,
  fileDate: '2026-10-21T15:00:00Z',
};
const IMPORT_STEPS: { stage: ImportStage; fraction: number }[] = [
  { stage: 'decoding', fraction: 0.1 },
  { stage: 'transcribing', fraction: 0.45 },
  { stage: 'diarizing', fraction: 0.8 },
  { stage: 'finishing', fraction: 0.95 },
];
const SUMMARY_STEPS: { stage: SummaryStage; fraction: number }[] = [
  { stage: 'extracting', fraction: 0.2 },
  { stage: 'coverageCheck', fraction: 0.55 },
  { stage: 'writing', fraction: 0.8 },
];
const IMPORT_FAULTS = {
  importFails: {
    reason: 'unreadable',
    message: 'This file could not be read. It may be damaged or not an audio file.',
  },
  importUnsupported: {
    reason: 'unsupportedFormat',
    message: 'This file type is not supported. Use a WAV, MP3, M4A, FLAC or Opus audio file.',
  },
  importDiskFull: {
    reason: 'diskFull',
    message: 'There is not enough disk space to import this file.',
  },
} as const;
const PICKED_STORAGE_LOCATION = '/Users/example/Documents/Scribe';

/** Armed faults change what the next matching call does; see `dev-triggers.ts`. */
export type ArmedFault =
  | 'deleteFails'
  | 'exportFails'
  | 'exportCancelled'
  | keyof typeof IMPORT_FAULTS
  | 'pickerCancelled'
  | 'deleteSlow'
  | 'summaryFails'
  | 'summaryStalls'
  | 'modelDownloadFails'
  | 'downloadOffline'
  | 'downloadDiskSpace'
  | 'downloadChecksum'
  | 'profileDeleteFails'
  | 'permissionDenied'
  | 'noModelInfo'
  | 'slowPc'
  | 'modelsMissing'
  | 'libraryRecovery'
  | 'startDenied';

type Handlers = {
  [K in CallName]: (
    request: BackendCalls[K]['request'],
  ) => BackendCalls[K]['response'] | Promise<BackendCalls[K]['response']>;
};
type Listener = (payload: never) => void;
type Timer = ReturnType<typeof setTimeout>;

function mergeSettings(settings: AppSettings, patch: SettingsPatch): AppSettings {
  return {
    ...settings,
    ...patch,
    audio: { ...settings.audio, ...patch.audio },
    autoDelete: { ...settings.autoDelete, ...patch.autoDelete },
    location: { ...settings.location, ...patch.location },
  };
}

function replaceById<T extends { id: string }>(items: T[], item: T): T[] {
  return items.map((existing) => (existing.id === item.id ? item : existing));
}

/** A new item takes the place of its old copy unless the user edited that copy. */
function keepEdited<T extends { id: string; edited: boolean }>(fresh: T[], previous: T[]): T[] {
  const edited = previous.filter((item) => item.edited);
  return [
    ...fresh.map((item) => edited.find((old) => old.id === item.id) ?? item),
    ...edited.filter((old) => !fresh.some((item) => item.id === old.id)),
  ];
}

function hasEdits(summary: MeetingSummaryDoc): boolean {
  return [
    ...summary.actionItems,
    ...summary.decisions,
    ...summary.openQuestions,
    ...(summary.narrative.brief ?? []),
    ...(summary.narrative.full ?? []),
  ].some((item) => item.edited);
}

function withItem(
  summary: MeetingSummaryDoc,
  update: SummaryItemUpdate,
  assignedId: string,
): MeetingSummaryDoc {
  switch (update.kind) {
    case 'add': {
      const evidence = { id: assignedId, alsoAtMs: [], needsReview: false, edited: true };
      switch (update.collection) {
        case 'actionItems':
          return {
            ...summary,
            actionItems: [...summary.actionItems, { ...update.item, ...evidence }],
          };
        case 'decisions':
          return { ...summary, decisions: [...summary.decisions, { ...update.item, ...evidence }] };
        case 'openQuestions':
          return {
            ...summary,
            openQuestions: [...summary.openQuestions, { ...update.item, ...evidence }],
          };
      }
      throw new ContractError({ code: 'invalidRequest', message: 'Unknown summary collection.' });
    }
    case 'remove': {
      const list = summary[update.collection];
      if (!list.some((entry) => entry.id === update.itemId)) {
        throw new ContractError({
          code: 'notFound',
          message: 'That summary item no longer exists.',
        });
      }
      return {
        ...summary,
        [update.collection]: list.filter((entry) => entry.id !== update.itemId),
      };
    }
    case 'narrative': {
      const item = { ...update.item, edited: true };
      const { brief, full } = summary.narrative;
      return {
        ...summary,
        narrative: {
          brief: brief && replaceById(brief, item),
          full: full && replaceById(full, item),
        },
      };
    }
    case 'actionItem':
      return {
        ...summary,
        actionItems: replaceById(summary.actionItems, { ...update.item, edited: true }),
      };
    case 'decision':
      return {
        ...summary,
        decisions: replaceById(summary.decisions, { ...update.item, edited: true }),
      };
    case 'openQuestion':
      return {
        ...summary,
        openQuestions: replaceById(summary.openQuestions, { ...update.item, edited: true }),
      };
  }
}

function finalized(segment: TranscriptSegment): TranscriptSegment {
  return finalizeProvisionalWords(segment) ?? segment;
}

/** The fixture pass that is already under way when the mock starts, as after an app restart. */
function midPassProgress(): Map<string, FinalPassProgress> {
  return new Map([
    [
      'meeting-final-pass',
      {
        meetingId: 'meeting-final-pass',
        stage: 'transcribing',
        fraction: 0.4,
        startedAt: '2026-10-29T17:00:00Z',
      },
    ],
  ]);
}

function toListItem(meeting: MeetingDetail, progress?: FinalPassProgress): MeetingListItem {
  return {
    id: meeting.id,
    title: meeting.title,
    startedAt: meeting.startedAt,
    durationMs: meeting.durationMs,
    origin: meeting.origin,
    status: meeting.status,
    summaryState: meeting.summaryState,
    speakerCount: meeting.speakerCount,
    ...(progress && meeting.status === 'finalPassRunning' ? { finalPassProgress: progress } : {}),
  };
}

export class MockBackend implements Backend {
  private readonly listeners = new Map<EventName, Set<Listener>>();
  private readonly armed = new Set<ArmedFault>();
  private performanceCheck: PerformanceCheckSummary | null = null;
  private stopCheck: (() => void) | null = null;
  private readonly savedExports = new Set<string>();
  private audioRun: { id: string; cancelled: boolean } | undefined;
  private readonly savedAudio = new Set<string>();
  /** Running summaries, with the state to restore if one is cancelled. */
  private readonly summaryRuns = new Map<
    string,
    { run: symbol; previous: MeetingSummaryDoc['state'] }
  >();
  private readonly prng = createPrng(20261030);
  private readonly transcripts = new Map<string, TranscriptSegment[]>();
  private readonly summaries = new Map<string, MeetingSummaryDoc>();
  private readonly chatNotes = new Map<string, { notes: ChatNotes; revision: number }>();
  private readonly notesLayouts = new Map<string, NotesLayout>();
  private lastNotesFormat: NotesFormat | null = null;
  private readonly history = new Map<string, { undo: TranscriptEdit[]; redo: TranscriptEdit[] }>();
  private settings: AppSettings = mergeSettings(
    DEFAULT_SETTINGS,
    readStored<SettingsPatch>(SETTINGS_KEY) ?? {},
  );
  private library: MeetingDetail[] = createLibrary();
  private latestProgress = midPassProgress();

  private profiles: VoiceProfile[] = VOICE_PROFILES.map((profile) => ({ ...profile }));
  private profileUndo: {
    kind: 'rename' | 'merge';
    before: VoiceProfile[];
    after: VoiceProfile[];
  }[] = [];
  private profileRedo: {
    kind: 'rename' | 'merge';
    before: VoiceProfile[];
    after: VoiceProfile[];
  }[] = [];
  private termUndo: VocabularyTerm[][] = [];
  private termRedo: VocabularyTerm[][] = [];
  private terms: VocabularyTerm[] = VOCABULARY_TERMS.map((term) => ({ ...term }));
  private suggestions: VocabularySuggestion[] = VOCABULARY_SUGGESTIONS.map((s) => ({ ...s }));
  private readonly meetingSpeakers = new Map<string, Speaker[]>();
  private readonly updatedModels = new Set<string>();
  /** The required files finished so far, while `modelsMissing` is armed. */
  private readonly requiredInstalled = new Set<string>();
  private downloadTimers: Timer[] | null = null;
  private summaryDownloadTimers: Timer[] | null = null;
  private summaryInstalled = true;
  private downloadStepMs = 250;
  private readonly modelUpdateTimers = new Map<ModelRole, Timer[]>();
  private recording: RecordingState = {
    status: 'idle',
    meetingId: null,
    elapsedMs: 0,
    pauseReason: null,
    privacyBannerRequired: false,
  };
  private audioCheckTimer: Timer | undefined;
  private ticker: ReturnType<typeof setInterval> | undefined;
  private meterTicker: ReturnType<typeof setInterval> | undefined;
  private readonly meterPrng = createPrng(20261031);
  private second = 0;
  private pauseSpans: ConfirmedPauseSpan[] = [];
  private recordingStartedAt = 0;
  private readonly revisions = new Map<string, number>();
  private readonly activeImports = new Map<string, ActiveImport & { timer: Timer }>();
  private readonly pickedFiles = new Map<string, PickedAudioFile>();
  private playback: { meetingId: string; positionMs: number } | null = null;
  private playbackRate = 1;
  private playbackTimer: ReturnType<typeof setInterval> | undefined;
  private readonly endedImports = new Set<string>();
  private health: RecordingHealth | null = null;
  private lag: TranscriptionLag | null = null;
  private liveStartMs = 0;
  private nextId = 1;

  call = (async (name: CallName, request?: unknown) => {
    if (!isValidRequest(name, request)) {
      throw new ContractError({ code: 'invalidRequest', message: 'That request is not valid.' });
    }
    const handler = this.handlers[name] as (request: unknown) => unknown;
    return handler(request);
  }) as Backend['call'];

  on: Backend['on'] = (name, listener) => {
    const set = this.listeners.get(name) ?? new Set<Listener>();
    this.listeners.set(name, set);
    set.add(listener as Listener);
    return () => set.delete(listener as Listener);
  };

  emit<K extends EventName>(name: K, payload: BackendEvents[K]): void {
    if (name === 'recordingHealth') this.health = payload as RecordingHealth;
    if (name === 'transcriptionLag') this.lag = payload as TranscriptionLag;
    if (name === 'summaryOutdated') {
      this.setSummaryState((payload as { meetingId: string }).meetingId, 'outdated');
    }
    this.listeners
      .get(name)
      ?.forEach((listener) => (listener as (value: unknown) => void)(payload));
  }

  /** Makes the next matching calls fail or return their degraded state. */
  arm(fault: ArmedFault): void {
    this.armed.add(fault);
  }

  isArmed(fault: ArmedFault): boolean {
    return this.armed.has(fault);
  }

  setLibrary(meetings: MeetingDetail[]): void {
    this.library = meetings;
  }

  setProfiles(profiles: VoiceProfile[]): void {
    this.profiles = profiles;
  }

  setTerms(terms: VocabularyTerm[]): void {
    this.terms = terms;
  }

  /** Replaces the library with its full sample state, clearing armed faults. */
  reset(): void {
    this.armed.clear();
    this.library = createLibrary();
    this.latestProgress = midPassProgress();
    this.summaries.clear();
    this.transcripts.clear();
    this.history.clear();
    this.profiles = VOICE_PROFILES.map((profile) => ({ ...profile }));
    this.terms = VOCABULARY_TERMS.map((term) => ({ ...term }));
    this.suggestions = VOCABULARY_SUGGESTIONS.map((s) => ({ ...s }));
    this.termUndo = [];
    this.termRedo = [];
    this.meetingSpeakers.clear();
    this.stopPlayback();
    for (const timers of this.modelUpdateTimers.values()) timers.forEach(clearTimeout);
    this.modelUpdateTimers.clear();
    this.updatedModels.clear();
    this.stopDownload();
    this.requiredInstalled.clear();
  }

  private finalPassStarts = new Map<string, string>();

  /** Sets what an already running pass reports in the meeting list, as after an app restart; null means no report yet. */
  setMidPassProgress(meetingId: string, report: FinalPassProgress | null): void {
    if (report) this.latestProgress.set(meetingId, report);
    else this.latestProgress.delete(meetingId);
  }

  private listItem(meeting: MeetingDetail): MeetingListItem {
    return toListItem(meeting, this.latestProgress.get(meeting.id));
  }

  private emitFinalPassProgress(
    meetingId: string,
    stage: 'queued' | 'transcribing' | 'diarizing' | 'finishing',
    fraction: number,
  ): void {
    const startedAt = this.finalPassStarts.get(meetingId) ?? new Date().toISOString();
    this.finalPassStarts.set(meetingId, startedAt);
    const report = { meetingId, stage, fraction, startedAt };
    this.latestProgress.set(meetingId, report);
    this.emit('finalPassProgress', report);
    if (stage === 'finishing' && fraction === 1) {
      this.finalPassStarts.delete(meetingId);
      this.latestProgress.delete(meetingId);
    }
  }

  /** What the end of a real final pass looks like to the UI: final words and a ready meeting. */
  finishFinalPass(): void {
    for (const meeting of this.library) {
      if (meeting.status !== 'finalPassRunning') continue;
      const segments = this.transcripts.get(meeting.id);
      if (segments) this.transcripts.set(meeting.id, segments.map(finalized));
      this.rewriteHistory(meeting.id, finalized);
      this.updateMeetingStatus(meeting.id, { status: 'ready', transcriptionFailure: null });
      this.emitFinalPassProgress(meeting.id, 'finishing', 1);
      this.emit('meetingChanged', this.listItem(this.findMeeting(meeting.id)));
    }
  }

  updateMeetingStatus(meetingId: string, patch: Partial<MeetingDetail>): void {
    const before = this.library.find((meeting) => meeting.id === meetingId);
    this.library = this.library.map((meeting) =>
      meeting.id === meetingId ? { ...meeting, ...patch } : meeting,
    );
    const after = this.library.find((meeting) => meeting.id === meetingId);
    if (
      after &&
      before &&
      JSON.stringify(this.listItem(after)) !== JSON.stringify(this.listItem(before))
    ) {
      this.emit('meetingChanged', this.listItem(after));
    }
  }

  dispose(): void {
    this.stopDownload();
    this.stopSummaryDownload();
    this.stopRecordingTimers();
    for (const timers of this.modelUpdateTimers.values()) timers.forEach(clearTimeout);
    this.modelUpdateTimers.clear();
    this.stopPlayback();
  }

  private profileHistoryState() {
    return {
      canUndo: this.profileUndo.length > 0,
      canRedo: this.profileRedo.length > 0,
      nextUndo: this.profileUndo.at(-1)?.kind ?? null,
      nextRedo: this.profileRedo.at(-1)?.kind ?? null,
    };
  }

  private changeProfileHistory(undoing: boolean) {
    const from = undoing ? this.profileUndo : this.profileRedo;
    const to = undoing ? this.profileRedo : this.profileUndo;
    const last = from.pop();
    if (last) {
      this.profiles = structuredClone(undoing ? last.before : last.after);
      to.push(last);
    }
    return this.profileHistoryState();
  }

  private recordProfileHistory(kind: 'rename' | 'merge', before: VoiceProfile[]) {
    this.profileUndo.push({ kind, before, after: structuredClone(this.profiles) });
    if (this.profileUndo.length > 30) this.profileUndo.shift();
    this.profileRedo = [];
  }

  private stopRecordingTimers(): void {
    clearInterval(this.ticker);
    clearInterval(this.meterTicker);
    this.ticker = undefined;
    this.meterTicker = undefined;
  }

  /** Starts a live meeting that already holds 8 hours of text, for performance checks. */
  startLongLiveMeeting(): void {
    if (this.recording.status !== 'idle') void this.handlers.stopRecording();
    const { meetingId } = this.handlers.startRecording({ title: '8-hour live meeting' }) as {
      meetingId: string;
    };
    const { segments, durationMs } = generateTranscript(meetingId, LONG_MEETING_WORDS, 8);
    this.transcripts.set(meetingId, segments);
    this.liveStartMs = durationMs;
    this.setRecording({ elapsedMs: durationMs });
  }

  private id(prefix: string): string {
    return `${prefix}-${this.nextId++}`;
  }

  private findMeeting(meetingId: string): MeetingDetail {
    const meeting = this.library.find((item) => item.id === meetingId);
    if (!meeting)
      throw new ContractError({ code: 'notFound', message: 'That meeting no longer exists.' });
    return meeting;
  }

  private transcriptOf(meetingId: string): TranscriptSegment[] {
    let segments = this.transcripts.get(meetingId);
    if (!segments) {
      const words = meetingId === LONG_MEETING_ID ? LONG_MEETING_WORDS : SHORT_MEETING_WORDS;
      const generated = generateTranscript(meetingId, words, meetingId.length * 7919).segments;
      const finalPass = this.findMeeting(meetingId).status === 'finalPassRunning';
      segments = withWordStates(
        meetingId === LONG_MEETING_ID ? generated : withDisfluencies(generated),
        finalPass ? 'provisional' : 'final',
      );
      if (meetingId === LONG_MEETING_ID) {
        // Invented stress fixture for virtualized jumps: a very long turn with a short overlap.
        const startMs = 4 * 60 * 60_000;
        const state = finalPass ? 'provisional' : 'final';
        const turnId = `${meetingId}-long-turn`;
        const longTurn: TranscriptSegment = {
          id: turnId,
          speakerId: 'sp-2',
          track: 'meeting',
          startMs,
          endMs: startMs + 420 * 345,
          words: Array.from({ length: 420 }, (_, index) => ({
            id: `${turnId}-w-${index}`,
            text: 'extended',
            startMs: startMs + index * 345,
            endMs: startMs + (index + 1) * 345,
            state,
            correctionId: null,
          })),
        };
        const overlapId = `${meetingId}-overlap`;
        const overlapStart = startMs + 60_000;
        const overlap: TranscriptSegment = {
          id: overlapId,
          speakerId: 'sp-3',
          track: 'meeting',
          startMs: overlapStart,
          endMs: overlapStart + 4 * 345,
          words: Array.from({ length: 4 }, (_, index) => ({
            id: `${overlapId}-w-${index}`,
            text: 'overlap',
            startMs: overlapStart + index * 345,
            endMs: overlapStart + (index + 1) * 345,
            state,
            correctionId: null,
          })),
        };
        segments = segments.filter(
          (segment) => segment.endMs <= startMs || segment.startMs >= longTurn.endMs,
        );
        segments.push(longTurn, overlap);
        segments.sort((a, b) => a.startMs - b.startMs);
      }
      this.transcripts.set(meetingId, segments);
    }
    return segments;
  }

  private endAudioCheck(endReason: NonNullable<AudioCheckStatus['endReason']>): void {
    if (this.audioCheckTimer === undefined) return;
    clearTimeout(this.audioCheckTimer);
    this.audioCheckTimer = undefined;
    this.emit('audioCheck', {
      active: false,
      micDevice: null,
      micResult: 'listening',
      meetingResult: 'notChecked',
      endReason,
    });
  }

  private revisionOf(meetingId: string): number {
    return this.revisions.get(meetingId) ?? 0;
  }

  /** Reports each stage in turn, then runs `end`. Cancelling stops the pending stage's timer. */
  private runImportStages(importId: string, fileName: string, step: number, end: () => void) {
    const next = IMPORT_STEPS[step];
    if (!next) {
      this.finishImportLater(importId, fileName, IMPORT_STEP_MS, end);
      return;
    }
    this.emit('importProgress', { importId, fileName, ...next });
    const timer = setTimeout(
      () => this.runImportStages(importId, fileName, step + 1, end),
      IMPORT_STEP_MS,
    );
    this.activeImports.set(importId, {
      importId,
      fileName,
      stage: next.stage,
      fraction: next.fraction,
      cancelling: false,
      timer,
    });
  }

  private failImportLater(
    importId: string,
    fileName: string,
    failure: { reason: ImportFailureReason; message: string },
  ) {
    this.finishImportLater(importId, fileName, 300, () =>
      this.emit('importFailed', { importId, fileName, ...failure }),
    );
  }

  /** Owner decision 4: a recording that starts during an import stops the import. */
  private stopImportsForRecording(): void {
    for (const [importId, { fileName, timer }] of this.activeImports) {
      clearTimeout(timer);
      this.activeImports.delete(importId);
      this.endedImports.add(importId);
      this.emit('importFailed', {
        importId,
        fileName,
        reason: 'recordingInProgress',
        message: 'A recording started, so this import stopped. Try it again after the recording.',
      });
    }
  }

  /** Runs one import's last step, unless the import was cancelled first. */
  private finishImportLater(importId: string, fileName: string, delayMs: number, end: () => void) {
    const timer = setTimeout(() => {
      this.activeImports.delete(importId);
      this.endedImports.add(importId);
      end();
    }, delayMs);
    this.activeImports.set(importId, {
      importId,
      fileName,
      stage: 'finishing',
      fraction: 0.95,
      cancelling: false,
      timer,
    });
  }

  private speakersOf(meetingId: string): Speaker[] {
    return this.meetingSpeakers.get(meetingId) ?? MOCK_SPEAKERS;
  }

  private findSpeaker(meetingId: string, speakerId: string): Speaker {
    const speaker = this.speakersOf(meetingId).find((item) => item.id === speakerId);
    if (!speaker)
      throw new ContractError({ code: 'notFound', message: 'That speaker no longer exists.' });
    return speaker;
  }

  /** Replaces a meeting's speakers and moves the matching segments, then reports both. */
  private changeSpeakers(
    meetingId: string,
    speakers: Speaker[],
    changed: Speaker[],
    move?: { matches(segment: TranscriptSegment): boolean; to: string },
  ): void {
    const segments = this.transcriptOf(meetingId);
    const moved: TranscriptSegment[] = [];
    segments.forEach((segment, index) => {
      if (!move?.matches(segment)) return;
      const updated = { ...segment, speakerId: move.to };
      segments[index] = updated;
      moved.push(updated);
    });
    const added = speakers.length - this.speakersOf(meetingId).length;
    if (added !== 0) {
      const { speakerCount } = this.findMeeting(meetingId);
      this.updateMeetingStatus(meetingId, { speakerCount: speakerCount + added });
    }
    this.meetingSpeakers.set(meetingId, speakers);
    this.publishTranscriptChange(
      meetingId,
      { kind: 'replace', segments: moved, removedSegmentIds: [] },
      changed,
    );
    this.markSummaryOutdated(meetingId);
  }

  /** The mock moves whole segments; the real backend splits a segment at the selected words. */
  private rangeMatcher(meetingId: string, range: WordRange) {
    const segments = this.transcriptOf(meetingId);
    const indexOfWord = (wordId: string) =>
      segments.findIndex((segment) => segment.words.some((word) => word.id === wordId));
    const first = indexOfWord(range.firstWordId);
    const last = indexOfWord(range.lastWordId);
    if (first < 0 || last < first) {
      throw new ContractError({ code: 'invalidRequest', message: 'That selection is not valid.' });
    }
    const ids = new Set(segments.slice(first, last + 1).map((segment) => segment.id));
    return (segment: TranscriptSegment) => ids.has(segment.id);
  }

  private renameMeetingSpeaker(meetingId: string, speakerId: string, patch: Partial<Speaker>) {
    const updated = { ...this.findSpeaker(meetingId, speakerId), ...patch };
    const speakers = this.speakersOf(meetingId).map((speaker) =>
      speaker.id === speakerId ? updated : speaker,
    );
    this.changeSpeakers(meetingId, speakers, [updated]);
    return updated;
  }

  /** Tests: how long each step of the simulated model download takes. */
  setDownloadStepMs(ms: number): void {
    this.downloadStepMs = ms;
  }

  private stopDownload(): void {
    this.downloadTimers?.forEach(clearTimeout);
    this.downloadTimers = null;
  }

  setSummaryModelInstalled(installed: boolean): void {
    this.summaryInstalled = installed;
  }

  private stopSummaryDownload(): void {
    this.summaryDownloadTimers?.forEach(clearTimeout);
    this.summaryDownloadTimers = null;
  }

  private runSummaryDownload(): void {
    if (this.summaryDownloadTimers || this.summaryInstalled) return;
    const timers: Timer[] = [];
    this.summaryDownloadTimers = timers;
    const summary = MODELS.find((model) => model.role === 'summary') as ModelInfo;
    const fault = (
      [
        ['downloadDiskSpace', 'diskSpace'],
        ['downloadChecksum', 'checksum'],
        ['downloadOffline', 'offline'],
      ] as const
    ).find(([armed]) => this.armed.delete(armed));
    let at = 0;
    const later = (action: () => void) => {
      at += this.downloadStepMs;
      timers.push(
        setTimeout(() => {
          if (this.summaryDownloadTimers !== timers) return;
          action();
        }, at),
      );
    };
    if (fault) {
      later(() => {
        this.summaryDownloadTimers = null;
        this.emit('modelDownloadProgress', {
          role: 'summary',
          modelName: summary.name,
          state: 'failed',
          bytesDone: 0,
          bytesTotal: summary.sizeBytes,
          reason: fault[1],
          message:
            fault[1] === 'diskSpace'
              ? 'Not enough free disk space. Free up about 5.9 GB and try again.'
              : fault[1] === 'checksum'
                ? 'The downloaded summary file did not match its checksum and was deleted.'
                : 'The download stopped. Check your connection and retry.',
        });
      });
      return;
    }
    const emit = (state: ModelDownloadProgress['state'], fraction: number) => {
      this.emit('modelDownloadProgress', {
        role: 'summary',
        modelName: summary.name,
        state,
        bytesDone: Math.round(summary.sizeBytes * fraction),
        bytesTotal: summary.sizeBytes,
      });
    };
    later(() => emit('downloading', 0.3));
    later(() => emit('downloading', 0.8));
    later(() => emit('verifying', 1));
    later(() => {
      this.summaryDownloadTimers = null;
      this.summaryInstalled = true;
      emit('done', 1);
    });
  }

  /**
   * Simulates the real download of the missing required files: one run at a time, per-file and
   * overall bytes, cancel keeps the files finished so far, and a failure ends the run.
   */
  private runDownload(): void {
    if (this.downloadTimers || !this.armed.has('modelsMissing')) return;
    const todo = REQUIRED_MODELS.filter((model) => !this.requiredInstalled.has(model.version));
    if (todo.length === 0) return;
    const overallBytesTotal = todo.reduce((sum, model) => sum + model.sizeBytes, 0);
    const fault = (
      [
        ['downloadDiskSpace', 'diskSpace'],
        ['downloadChecksum', 'checksum'],
        ['downloadOffline', 'offline'],
        ['modelDownloadFails', 'offline'],
      ] as const
    ).find(([armed]) => this.armed.delete(armed));
    const timers: Timer[] = [];
    this.downloadTimers = timers;
    let at = 0;
    let finished = 0;
    const later = (action: () => void) => {
      at += this.downloadStepMs;
      timers.push(setTimeout(action, at));
    };
    const event = (
      model: ModelInfo,
      state: ModelDownloadProgress['state'],
      fraction: number,
      extra: Partial<ModelDownloadProgress> = {},
    ) => {
      const bytesDone = Math.round(model.sizeBytes * fraction);
      this.emit('modelDownloadProgress', {
        role: model.role,
        modelName: model.name,
        state,
        bytesDone,
        bytesTotal: model.sizeBytes,
        overallBytesDone: finished + (state === 'done' ? 0 : bytesDone),
        overallBytesTotal,
        ...extra,
      });
    };
    const fail = (model: ModelInfo, reason: 'offline' | 'checksum' | 'diskSpace', done: number) =>
      later(() => {
        this.downloadTimers = null;
        event(model, 'failed', done, {
          reason,
          message:
            reason === 'checksum'
              ? 'The downloaded file did not match its checksum and was deleted.'
              : reason === 'diskSpace'
                ? 'Not enough free disk space. Free up about 1062 MB and try again.'
                : 'The download stopped. Check your connection and retry.',
        });
      });
    if (fault?.[1] === 'diskSpace') return fail(todo[0] as ModelInfo, 'diskSpace', 0);
    for (const [index, model] of todo.entries()) {
      later(() => event(model, 'downloading', 0.3));
      // A network or checksum failure strikes in the second file, or the only one left.
      if (fault && index === Math.min(1, todo.length - 1)) return fail(model, fault[1], 0.3);
      later(() => event(model, 'downloading', 0.8));
      later(() => event(model, 'verifying', 1));
      later(() => {
        this.requiredInstalled.add(model.version);
        finished += model.sizeBytes;
        const last = index === todo.length - 1;
        if (last) {
          this.downloadTimers = null;
          this.armed.delete('modelsMissing');
        }
        event(model, 'done', 1, last ? { message: 'Models ready. Reopen Scribe to finish.' } : {});
      });
    }
  }

  private emitModelProgress(
    role: ModelRole,
    state: ModelDownloadProgress['state'],
    fraction: number,
    message?: string,
  ): void {
    const model = MODELS.find((item) => item.role === role) as ModelInfo;
    const update = MODEL_UPDATES.find((item) => item.role === role);
    const bytesTotal = update?.sizeBytes ?? model.sizeBytes;
    this.emit('modelDownloadProgress', {
      role,
      modelName: model.name,
      state,
      bytesDone: Math.round(bytesTotal * fraction),
      bytesTotal,
      ...(message ? { message } : {}),
    });
  }

  private notesPromptOf(meetingId: string): NotesPrompt {
    const { status } = this.findMeeting(meetingId);
    if (status !== 'ready' && status !== 'recovered' && status !== 'transcriptionFailed') {
      throw new ContractError({
        code: 'conflict',
        message: "The final transcript isn't ready yet.",
      });
    }
    const last = this.lastNotesFormat;
    const layout = this.notesLayouts.get(meetingId) ?? (last ? { format: last, agenda: '' } : null);
    return {
      meetingId,
      revision: this.revisionOf(meetingId),
      layout,
      parts: layout ? notesParts(this.transcriptOf(meetingId), layout) : [],
    };
  }

  private chatNotesOf(meetingId: string): ChatNotes | null {
    const saved = this.chatNotes.get(meetingId);
    if (!saved) return null;
    return { ...saved.notes, outdated: saved.revision !== this.revisionOf(meetingId) };
  }

  private summaryOf(meetingId: string): MeetingSummaryDoc {
    const meeting = this.findMeeting(meetingId);
    let summary = this.summaries.get(meetingId);
    if (!summary) {
      summary = createSummary(meetingId, meeting.summaryState);
      this.summaries.set(meetingId, summary);
    }
    return summary;
  }

  private setSummaryState(meetingId: string, state: MeetingSummaryDoc['state']): void {
    const summary = this.summaryOf(meetingId);
    this.summaries.set(meetingId, { ...summary, state });
    this.updateMeetingStatus(meetingId, { summaryState: state });
  }

  /** Reports each stage in turn, then writes one length and keeps every edited item. */
  private runSummaryStages(
    meetingId: string,
    length: SummaryLength,
    step: number,
    run: symbol,
  ): void {
    if (this.summaryRuns.get(meetingId)?.run !== run) return;
    const next = SUMMARY_STEPS[step];
    if (next) {
      this.emit('summaryProgress', { meetingId, ...next });
      setTimeout(() => this.runSummaryStages(meetingId, length, step + 1, run), SUMMARY_STEP_MS);
      return;
    }
    this.summaryRuns.delete(meetingId);
    if (!this.library.some((meeting) => meeting.id === meetingId)) return;
    const previous = this.summaryOf(meetingId);
    const fresh = createSummary(meetingId, 'ready');
    const merged: MeetingSummaryDoc = {
      ...fresh,
      narrative: {
        ...previous.narrative,
        [length]: keepEdited(fresh.narrative[length] ?? [], previous.narrative[length] ?? []),
      },
      actionItems: keepEdited(fresh.actionItems, previous.actionItems),
      decisions: keepEdited(fresh.decisions, previous.decisions),
      openQuestions: keepEdited(fresh.openQuestions, previous.openQuestions),
    };
    const state = hasEdits(merged) ? 'edited' : 'ready';
    this.summaries.set(meetingId, { ...merged, state });
    this.updateMeetingStatus(meetingId, { summaryState: state });
    this.emit('summaryProgress', { meetingId, stage: 'done', fraction: 1 });
  }

  private stopPlayback(): void {
    clearInterval(this.playbackTimer);
    this.playback = null;
  }

  /** A meeting still recording keeps `durationMs` at 0 until it stops, so its end is the live text. */
  private audioEndMs(meetingId: string): number {
    if (this.recording.meetingId === meetingId) return this.liveStartMs;
    return this.library.find((meeting) => meeting.id === meetingId)?.durationMs ?? 0;
  }

  private startPlayback(meetingId: string, positionMs: number): void {
    this.stopPlayback();
    this.findMeeting(meetingId);
    const playback = { meetingId, positionMs: Math.min(positionMs, this.audioEndMs(meetingId)) };
    this.emit('playbackPosition', { ...playback, isPlaying: true });
    this.playback = playback;
    this.playbackTimer = setInterval(() => {
      const endMs = this.audioEndMs(meetingId);
      playback.positionMs = Math.min(
        playback.positionMs + PLAYBACK_STEP_MS * this.playbackRate,
        endMs,
      );
      const isPlaying = playback.positionMs < endMs;
      this.emit('playbackPosition', { ...playback, isPlaying });
      if (!isPlaying) this.stopPlayback();
    }, PLAYBACK_STEP_MS);
  }

  private textMatches(meetingId: string, needle: string): SearchMatch[] {
    const matches: SearchMatch[] = [];
    for (const segment of this.transcriptOf(meetingId)) {
      const snippet = segment.words.map((word) => word.text).join(' ');
      if (snippet.toLowerCase().includes(needle)) {
        matches.push({ segmentId: segment.id, startMs: segment.startMs, snippet });
      }
      if (matches.length === MAX_SEARCH_MATCHES) break;
    }
    return matches;
  }

  private setRecording(patch: Partial<RecordingState>): void {
    const previous = this.recording;
    this.recording = { ...this.recording, ...patch };
    const meetingId = previous.meetingId ?? this.recording.meetingId;
    if (meetingId && this.recordingStartedAt > 0) {
      const atMs = Math.max(0, Date.now() - this.recordingStartedAt);
      if (previous.status !== 'paused' && this.recording.status === 'paused') {
        this.pauseSpans.push({
          startMs: atMs,
          endMs: null,
          reason: this.recording.pauseReason ?? 'user',
        });
        this.emit('pauseSpansChanged', { meetingId, spans: [...this.pauseSpans] });
      } else if (previous.status === 'paused' && this.recording.status !== 'paused') {
        const last = this.pauseSpans.at(-1);
        if (last?.endMs === null) {
          this.pauseSpans[this.pauseSpans.length - 1] = { ...last, endMs: atMs };
          this.emit('pauseSpansChanged', { meetingId, spans: [...this.pauseSpans] });
        }
      }
    }
    this.emit('recordingStateChanged', this.recording);
  }

  private tick(): void {
    this.second += 1;
    const step = SCRIPT.find((entry) => entry.atSecond === this.second)?.step;
    if (step) this.runStep(step);
    if (this.recording.status !== 'recording') return;
    this.recording = { ...this.recording, elapsedMs: this.recording.elapsedMs + 1000 };
    this.emit('recordingStateChanged', this.recording);
    this.appendLiveSegment();
    this.confirmOlderSegments();
  }

  private emitLevels(): void {
    if (this.recording.status !== 'recording') return;
    this.emit('levelMeter', {
      micDb: -60 + this.meterPrng.int(0, 40),
      meetingDb: -55 + this.meterPrng.int(0, 35),
    });
  }

  private publishTranscriptChange(
    meetingId: string,
    change: BackendEvents['transcriptChanged']['change'],
    speakers: Speaker[] = [],
  ): void {
    const revision = this.revisionOf(meetingId) + 1;
    this.revisions.set(meetingId, revision);
    this.emit('transcriptChanged', { meetingId, revision, change, speakers });
  }

  /** Requirements: after transcript edits, the summary shows "May be outdated". */
  private markSummaryOutdated(meetingId: string): void {
    const state = this.library.find((meeting) => meeting.id === meetingId)?.summaryState;
    if (state === 'ready' || state === 'edited') this.emit('summaryOutdated', { meetingId });
  }

  private confirmOlderSegments(): void {
    const meetingId = this.recording.meetingId as string;
    const segments = this.transcripts.get(meetingId) ?? [];
    const index = segments.length - 1 - PROVISIONAL_SEGMENTS;
    const confirmed = index >= 0 ? finalizeProvisionalWords(segments[index]) : null;
    if (!confirmed) return;
    segments[index] = confirmed;
    this.publishTranscriptChange(meetingId, {
      kind: 'replace',
      segments: [confirmed],
      removedSegmentIds: [],
    });
  }

  private correct(
    meetingId: string,
    range: WordRange,
    text: string,
    remember: boolean,
    applyToAll = false,
  ) {
    const segments = this.transcriptOf(meetingId);
    const edit = correctWordRange(segments, range, text, this.id('correction'));
    if (!edit) {
      throw new ContractError({ code: 'notFound', message: 'That text is no longer available.' });
    }
    if (remember) this.rememberTerm(text, edit.originalText);
    this.applyEdit(meetingId, edit.before, edit.after);
    const target = edit.originalText.split(' ');
    const before = new Map(edit.before.map((segment) => [segment.id, segment]));
    const runs: WordRange[] = [];
    for (const segment of applyToAll ? this.transcriptOf(meetingId) : []) {
      for (let at = 0; at + target.length <= segment.words.length; at++) {
        const run = segment.words.slice(at, at + target.length);
        if (run.some((word, k) => word.text !== target[k] || word.state === 'corrected')) continue;
        runs.push({ firstWordId: run[0]!.id, lastWordId: run.at(-1)!.id });
        at += target.length - 1;
      }
    }
    for (const run of runs) {
      const other = correctWordRange(
        this.transcriptOf(meetingId),
        run,
        text,
        this.id('correction'),
      );
      if (!other) continue;
      for (const item of other.before) if (!before.has(item.id)) before.set(item.id, item);
      this.applyEdit(meetingId, other.before, other.after);
    }
    const touched = new Set(before.keys());
    const finals = this.transcriptOf(meetingId).filter((segment) => touched.has(segment.id));
    return this.pushUndo(meetingId, { before: [...before.values()], after: finals });
  }

  private rememberTerm(term: string, misheard: string): void {
    this.terms = [
      ...this.terms,
      {
        id: this.id('term-learned'),
        term,
        misheard: [misheard],
        contexts: [],
        enabled: true,
        history: [{ at: new Date().toISOString(), action: 'created', detail: 'From a correction' }],
      },
    ];
  }

  /** Swaps `from` for `to` in a meeting's transcript and tells the UI what changed. */
  private applyEdit(meetingId: string, from: TranscriptSegment[], to: TranscriptSegment[]): void {
    const segments = this.transcriptOf(meetingId);
    const kept = new Set(to.map((segment) => segment.id));
    const removedSegmentIds = from.map((segment) => segment.id).filter((id) => !kept.has(id));
    const next = segments.filter((segment) => !removedSegmentIds.includes(segment.id));
    for (const segment of to) {
      const index = next.findIndex((item) => item.id === segment.id);
      if (index >= 0) next[index] = segment;
      else next.push(segment);
    }
    next.sort((a, b) => a.startMs - b.startMs);
    segments.splice(0, segments.length, ...next);
    this.publishTranscriptChange(meetingId, { kind: 'replace', segments: to, removedSegmentIds });
    this.markSummaryOutdated(meetingId);
  }

  private appendLiveSegment(): void {
    const meetingId = this.recording.meetingId as string;
    const segments = this.transcripts.get(meetingId) ?? [];
    const segment = generateSegment({
      meetingId,
      index: segments.length,
      startMs: this.liveStartMs,
      state: 'provisional',
      prng: this.prng,
    });
    segments.push(segment);
    this.transcripts.set(meetingId, segments);
    this.liveStartMs = segment.endMs;
    this.publishTranscriptChange(meetingId, { kind: 'append', segments: [segment] });
  }

  private runStep(step: ScriptStep): void {
    switch (step.kind) {
      case 'pause':
        this.setRecording({ status: 'paused', pauseReason: 'user' });
        break;
      case 'resume':
        this.setRecording({ status: 'recording', pauseReason: null });
        break;
      case 'deviceChange':
        this.emit('deviceChanged', {
          kind: 'added',
          device: INPUT_DEVICES[1] as (typeof INPUT_DEVICES)[number],
          suggestSwitch: true,
        });
        break;
      case 'lagSpike':
        this.emit('transcriptionLag', { status: 'lagging', lagMs: step.lagMs });
        break;
      case 'lagClear':
        this.emit('transcriptionLag', { status: 'ok', lagMs: 1200 });
        break;
    }
  }

  private readonly handlers: Handlers = {
    startRecording: ({ title }) => {
      if (this.recording.status !== 'idle') {
        throw new ContractError({ code: 'conflict', message: 'A recording is already running.' });
      }
      if (this.armed.delete('startDenied')) {
        throw new ContractError({
          code: 'permissionDenied',
          message: 'Scribe does not have permission to use the microphone.',
        });
      }
      this.stopImportsForRecording();
      this.endAudioCheck('recordingStarted');
      const meetingId = this.id('meeting-live');
      this.library = [
        {
          id: meetingId,
          title: title ?? 'Scripted live meeting',
          startedAt: new Date().toISOString(),
          durationMs: 0,
          origin: 'recorded',
          status: 'recording',
          summaryState: 'notGenerated',
          speakerCount: MOCK_SPEAKERS.length,
          gaps: [],
          hasAudio: true,
        },
        ...this.library,
      ];
      this.emit('meetingChanged', this.listItem(this.findMeeting(meetingId)));
      this.transcripts.set(meetingId, []);
      this.second = 0;
      this.liveStartMs = 0;
      this.recordingStartedAt = Date.now();
      this.pauseSpans = [];
      this.setRecording({
        status: 'recording',
        meetingId,
        elapsedMs: 0,
        privacyBannerRequired: isListedState(this.settings.location.usState),
      });
      const health: RecordingHealth = { level: 'ok', warnings: [], diskFreeBytes: FULL_DISK_BYTES };
      this.emit('recordingHealth', health);
      const lag: TranscriptionLag = { status: 'ok', lagMs: 1200 };
      this.emit('transcriptionLag', lag);
      this.ticker = setInterval(() => this.tick(), 1000);
      this.meterTicker = setInterval(() => this.emitLevels(), METER_INTERVAL_MS);
      return { meetingId };
    },
    pauseRecording: () => this.setRecording({ status: 'paused', pauseReason: 'user' }),
    resumeRecording: () => this.setRecording({ status: 'recording', pauseReason: null }),
    stopRecording: () => {
      this.stopRecordingTimers();
      const meetingId = this.recording.meetingId;
      if (meetingId && this.playback?.meetingId === meetingId) {
        const { positionMs } = this.playback;
        this.stopPlayback();
        this.emit('playbackPosition', { meetingId, positionMs, isPlaying: false });
      }
      if (meetingId) {
        this.updateMeetingStatus(meetingId, {
          status: 'finalPassRunning',
          durationMs: this.recording.elapsedMs,
        });
        this.emitFinalPassProgress(meetingId, 'transcribing', 0.1);
      }
      this.setRecording({
        status: 'idle',
        meetingId: null,
        elapsedMs: 0,
        privacyBannerRequired: false,
      });
      this.emit('transcriptionLag', { status: 'off', lagMs: 0 });
      this.health = null;
    },
    getRecordingSnapshot: () => ({
      state: this.recording,
      pauseSpans: [...this.pauseSpans],
      health: this.health,
      transcription: this.lag,
    }),

    pickAudioFile: () => {
      if (this.armed.delete('pickerCancelled')) return null;
      const file = { ...PICKED_FILE, fileToken: this.id('file') };
      this.pickedFiles.set(file.fileToken, file);
      return file;
    },
    importAudioFile: ({ fileToken, buildVoiceProfiles }) => {
      const privacyBannerRequired =
        buildVoiceProfiles && isListedState(this.settings.location.usState);
      const importId = this.id('import');
      const { fileName, fileDate } = this.pickedFiles.get(fileToken) ?? PICKED_FILE;
      if (this.recording.status !== 'idle') {
        this.failImportLater(importId, fileName, {
          reason: 'recordingInProgress',
          message: 'A recording is running. Try this import again after the recording.',
        });
        return { importId, privacyBannerRequired };
      }
      for (const fault of ['importFails', 'importUnsupported', 'importDiskFull'] as const) {
        if (this.armed.delete(fault)) {
          this.failImportLater(importId, fileName, IMPORT_FAULTS[fault]);
          return { importId, privacyBannerRequired };
        }
      }
      this.runImportStages(importId, fileName, 0, () => {
        const meetingId = this.id('meeting-import');
        this.library = [
          {
            id: meetingId,
            title: fileName,
            startedAt: fileDate,
            durationMs: 26 * 60_000,
            origin: 'imported',
            status: 'ready',
            summaryState: 'notGenerated',
            speakerCount: 2,
            gaps: [],
            hasAudio: true,
          },
          ...this.library,
        ];
        this.emit('importFinished', { importId, meetingId });
      });
      return { importId, privacyBannerRequired };
    },
    listImports: () =>
      [...this.activeImports.values()].map(
        ({ importId, fileName, stage, fraction, cancelling }) => ({
          importId,
          fileName,
          stage,
          fraction,
          cancelling,
        }),
      ),
    cancelImport: ({ importId }) => {
      if (this.endedImports.has(importId)) return;
      const running = this.activeImports.get(importId);
      if (!running) {
        throw new ContractError({ code: 'notFound', message: 'That import no longer exists.' });
      }
      clearTimeout(running.timer);
      this.activeImports.delete(importId);
      this.endedImports.add(importId);
      this.emit('importCancelled', { importId, fileName: running.fileName });
    },

    listInputDevices: () => INPUT_DEVICES,
    listMeetingApps: () => MEETING_APPS,
    selectSources: (selection) => {
      if (this.recording.status === 'recording' || this.recording.status === 'paused') {
        const { micDeviceId, meetingAppId } = this.settings.audio;
        const micChanged = selection.micDeviceId !== micDeviceId;
        const appChanged = selection.meetingAppId !== meetingAppId;
        const conflict = (message: string) => new ContractError({ code: 'conflict', message });
        if (micChanged && appChanged) {
          throw conflict(
            'Change the microphone and the meeting app one at a time while recording.',
          );
        }
        const app = MEETING_APPS.find((item) => item.id === selection.meetingAppId);
        if (appChanged && app && !app.isRunning)
          throw conflict('That app is not playing audio yet.');
      }
      this.settings = mergeSettings(this.settings, { audio: selection });
    },

    startAudioCheck: () => {
      if (this.recording.status !== 'idle') {
        throw new ContractError({ code: 'conflict', message: 'Stop recording to test the mic.' });
      }
      this.audioCheckTimer = setTimeout(() => this.endAudioCheck('timedOut'), 120_000);
      this.emit('audioCheck', {
        active: true,
        micDevice: INPUT_DEVICES[0] ?? null,
        micResult: 'hearing',
        meetingResult: 'notChecked',
      });
      this.emit('levelMeter', { micDb: -24, meetingDb: null });
    },
    stopAudioCheck: () => this.endAudioCheck('stopped'),

    getTranscript: ({ meetingId, offset, limit }) => {
      const raw = this.transcriptOf(meetingId);
      const { segments: all, hidden } = hideWords(raw, {
        fillers: this.settings.hideFillerWords,
        repeats: this.settings.hideRepeatedWords,
      });
      return {
        meetingId,
        revision: this.revisionOf(meetingId),
        totalSegments: all.length,
        totalWords: all.reduce((sum, segment) => sum + segment.words.length, 0),
        segments: all.slice(offset, offset + limit),
        speakers: this.speakersOf(meetingId),
        hiddenCounts: hidden,
        hideableCounts: hideWords(raw, { fillers: true, repeats: true }).hidden,
      };
    },
    getUndoState: ({ meetingId }) => {
      this.findMeeting(meetingId);
      return this.undoStateOf(meetingId);
    },
    applyCorrection: ({ meetingId, range, text, remember, applyToAll }) =>
      this.correct(meetingId, range, text, remember, applyToAll),
    reassignSpeaker: ({ meetingId, range, speakerId }) => {
      this.findSpeaker(meetingId, speakerId);
      if (selectionOverlapsOtherSpeech(this.transcriptOf(meetingId), range)) {
        throw new ContractError({
          code: 'conflict',
          message: 'These words overlap other speech.',
        });
      }
      const edit = reassignWordRange(this.transcriptOf(meetingId), range, speakerId);
      if (!edit) {
        throw new ContractError({ code: 'notFound', message: 'That text is no longer available.' });
      }
      this.applyEdit(meetingId, edit.before, edit.after);
      return this.pushUndo(meetingId, edit);
    },
    undo: ({ meetingId }) => this.moveUndo(meetingId, -1),
    redo: ({ meetingId }) => this.moveUndo(meetingId, 1),
    seekAudio: ({ meetingId, positionMs }) => this.startPlayback(meetingId, positionMs),
    pauseAudio: ({ meetingId }) => {
      const positionMs = this.playback?.meetingId === meetingId ? this.playback.positionMs : 0;
      this.stopPlayback();
      this.emit('playbackPosition', { meetingId, positionMs, isPlaying: false });
    },
    setPlaybackRate: ({ meetingId, rate }) => {
      this.findMeeting(meetingId);
      this.playbackRate = rate;
    },
    // The mock moves the clock only; it has no audio files to serve.
    getPlaybackMedia: () => ({ chunks: [], nextPositionMs: null }),

    listSpeakerSuggestions: ({ meetingId }) => {
      if (meetingId) this.findMeeting(meetingId);
      return [];
    },
    getProfileClips: ({ profileId }) => {
      if (!this.profiles.some((profile) => profile.id === profileId)) {
        throw new ContractError({
          code: 'notFound',
          message: 'That voice profile no longer exists.',
        });
      }
      // The same eligibility as the real handler: saved audio, one voice, 4 to 10 s, not in the
      // first 30 s, no other speaker or gap inside.
      const clips: ProfileClip[] = [];
      for (const meeting of this.library) {
        if (clips.length >= 3) break;
        if (meeting.status !== 'ready' || !meeting.hasAudio) continue;
        const speakers = this.speakersOf(meeting.id).filter((item) => item.profileId === profileId);
        if (speakers.length !== 1) continue;
        const all = this.transcriptOf(meeting.id);
        const segment = all.find((item) => {
          const length = item.endMs - item.startMs;
          if (item.speakerId !== speakers[0]?.id) return false;
          if (length < 4000 || length > 10_000 || item.startMs < 30_000) return false;
          const overlaps = (start: number, end: number) => item.startMs < end && start < item.endMs;
          if (
            all.some(
              (other) => other.speakerId !== item.speakerId && overlaps(other.startMs, other.endMs),
            )
          ) {
            return false;
          }
          return !meeting.gaps.some(
            (gap) =>
              (gap.track === 'both' || gap.track === item.track) &&
              overlaps(gap.startMs, gap.endMs),
          );
        });
        if (!segment) continue;
        clips.push({
          meetingId: meeting.id,
          meetingTitle: meeting.title,
          date: meeting.startedAt,
          startMs: segment.startMs,
          endMs: segment.endMs,
          track: segment.track,
          text: segment.words.map((word) => word.text).join(' '),
        });
      }
      return { clips };
    },
    getProfileUndoState: () => this.profileHistoryState(),
    undoProfileChange: () => this.changeProfileHistory(true),
    redoProfileChange: () => this.changeProfileHistory(false),
    listProfiles: () => this.profiles,
    renameSpeaker: ({ target, name }) => {
      if (target.kind === 'profile') {
        const before = structuredClone(this.profiles);
        this.profiles = this.profiles.map((profile) =>
          profile.id === target.profileId ? { ...profile, name } : profile,
        );
        this.recordProfileHistory('rename', before);
        return;
      }
      // Like the real backend: only this meeting changes, never the voice profile, and the
      // rename can be undone with the transcript's Undo.
      const { meetingId, speakerId } = target;
      const speakersBefore = this.speakersOf(meetingId);
      this.renameMeetingSpeaker(meetingId, speakerId, {
        label: name,
        kind: 'named',
      });
      const speakersAfter = this.speakersOf(meetingId);
      this.pushUndo(meetingId, {
        before: [],
        after: [],
        speakers: { before: speakersBefore, after: speakersAfter },
      });
    },
    mergeSpeakers: (merge) => {
      if (merge.kind === 'profiles') {
        const before = structuredClone(this.profiles);
        const from = this.profiles.find((profile) => profile.id === merge.from);
        this.profiles = this.profiles
          .filter((profile) => profile.id !== merge.from)
          .map((profile) =>
            profile.id === merge.into
              ? { ...profile, meetingCount: profile.meetingCount + (from?.meetingCount ?? 0) }
              : profile,
          );
        this.recordProfileHistory('merge', before);
        return;
      }
      const { meetingId, from, into } = merge;
      this.findSpeaker(meetingId, from);
      this.findSpeaker(meetingId, into);
      const speakers = this.speakersOf(meetingId).filter((speaker) => speaker.id !== from);
      this.changeSpeakers(meetingId, speakers, [], {
        matches: (segment) => segment.speakerId === from,
        to: into,
      });
      this.rewriteHistory(meetingId, (segment) =>
        segment.speakerId === from ? { ...segment, speakerId: into } : segment,
      );
    },
    splitSpeaker: ({ meetingId, range, newLabel }) => {
      if (selectionOverlapsOtherSpeech(this.transcriptOf(meetingId), range)) {
        throw new ContractError({
          code: 'conflict',
          message: 'These words overlap other speech.',
        });
      }
      const speaker: Speaker = {
        id: this.id('sp-split'),
        label: newLabel,
        kind: 'named',
        profileId: null,
      };
      this.changeSpeakers(meetingId, [...this.speakersOf(meetingId), speaker], [speaker], {
        matches: this.rangeMatcher(meetingId, range),
        to: speaker.id,
      });
      return { speakerId: speaker.id };
    },
    deleteProfile: ({ profileId }) =>
      new Promise((resolve, reject) => {
        const fails = this.armed.delete('profileDeleteFails');
        setTimeout(() => {
          if (fails) {
            const message = 'The voice data could not be deleted. Try again.';
            reject(new ContractError({ code: 'internal', message }));
            return;
          }
          this.profiles = this.profiles.filter((profile) => profile.id !== profileId);
          this.profileUndo = [];
          this.profileRedo = [];
          resolve();
        }, 500);
      }),
    answerSpeakerSuggestion: ({ meetingId, speakerId, profileId, accepted }) => {
      if (!accepted) return;
      const profile = this.profiles.find((item) => item.id === profileId);
      this.renameMeetingSpeaker(meetingId, speakerId, {
        label: profile?.name ?? 'Unnamed voice',
        kind: 'named',
        profileId,
      });
    },

    getVocabularyUndoState: () => ({
      canUndo: this.termUndo.length > 0,
      canRedo: this.termRedo.length > 0,
    }),
    undoVocabulary: () => {
      const previous = this.termUndo.pop();
      if (previous) {
        this.termRedo.push(structuredClone(this.terms));
        this.terms = previous;
      }
      return { canUndo: this.termUndo.length > 0, canRedo: this.termRedo.length > 0 };
    },
    redoVocabulary: () => {
      const next = this.termRedo.pop();
      if (next) {
        this.termUndo.push(structuredClone(this.terms));
        this.terms = next;
      }
      return { canUndo: this.termUndo.length > 0, canRedo: this.termRedo.length > 0 };
    },
    listTerms: () => this.terms,
    listVocabularySuggestions: () => this.suggestions,
    answerVocabularySuggestion: ({ id, accepted }) => {
      const suggestion = this.suggestions.find((item) => item.id === id);
      if (!suggestion) {
        throw new ContractError({ code: 'conflict', message: 'That suggestion changed.' });
      }
      this.suggestions = this.suggestions.filter((item) => item.id !== id);
      if (accepted) {
        // Fixture terms already use term-1..3, so a fresh id must skip any that are taken.
        let termId = this.id('term');
        while (this.terms.some((item) => item.id === termId)) termId = this.id('term');
        this.terms = [
          ...this.terms,
          {
            id: termId,
            term: suggestion.term,
            misheard: suggestion.misheard,
            contexts: [],
            enabled: true,
            history: [
              { at: new Date().toISOString(), action: 'created', detail: 'From a suggestion' },
            ],
          },
        ];
      }
    },
    updateTerm: ({ id, patch }) => {
      const term = this.terms.find((item) => item.id === id);
      if (!term)
        throw new ContractError({ code: 'notFound', message: 'That term no longer exists.' });
      this.termUndo.push(structuredClone(this.terms));
      this.termRedo = [];
      const at = new Date().toISOString();
      const history = [...term.history];
      if (patch.enabled === true && !term.enabled) {
        history.push({ at, action: 'enabled', detail: 'Turned on by you' });
      }
      if (patch.enabled === false && term.enabled) {
        history.push({ at, action: 'disabled', detail: 'Turned off by you' });
      }
      if (patch.term !== undefined && patch.term !== term.term) {
        history.push({ at, action: 'edited', detail: `Spelling changed from ${term.term}` });
      }
      for (const misheard of patch.misheard ?? []) {
        if (!term.misheard.includes(misheard)) {
          history.push({ at, action: 'misheardAdded', detail: misheard });
        }
      }
      const updated = { ...term, ...patch, history };
      this.terms = this.terms.map((item) => (item.id === id ? updated : item));
      return updated;
    },
    deleteTerm: ({ id }) => {
      if (this.terms.some((term) => term.id === id)) {
        this.termUndo.push(structuredClone(this.terms));
        this.termRedo = [];
      }
      this.terms = this.terms.filter((term) => term.id !== id);
    },

    getSummary: ({ meetingId }) => this.summaryOf(meetingId),
    generateSummary: ({ meetingId, length }) => {
      this.findMeeting(meetingId);
      if (this.armed.delete('summaryFails')) {
        const message = 'The summary could not be generated. Try again.';
        this.emit('summaryProgress', { meetingId, stage: 'failed', fraction: 0, message });
        return;
      }
      const run = Symbol('summary');
      this.summaryRuns.set(meetingId, { run, previous: this.summaryOf(meetingId).state });
      this.setSummaryState(meetingId, 'generating');
      if (this.armed.delete('summaryStalls')) {
        this.emit('summaryProgress', { meetingId, stage: 'extracting', fraction: 0.2 });
        return;
      }
      this.runSummaryStages(meetingId, length, 0, run);
    },
    cancelSummary: ({ meetingId }) => {
      this.findMeeting(meetingId);
      const running = this.summaryRuns.get(meetingId);
      if (!running) return;
      this.summaryRuns.delete(meetingId);
      this.setSummaryState(meetingId, running.previous);
      this.emit('summaryProgress', {
        meetingId,
        stage: 'failed',
        fraction: 0,
        message: 'Summary cancelled.',
      });
    },
    updateSummaryItem: ({ meetingId, update }) => {
      const summary = this.summaryOf(meetingId);
      const state = summary.state === 'outdated' ? 'outdated' : 'edited';
      const updated = { ...withItem(summary, update, this.id('summary-item')), state } as const;
      this.summaries.set(meetingId, updated);
      this.updateMeetingStatus(meetingId, { summaryState: state });
      return updated;
    },

    getNotesPrompt: ({ meetingId }) => this.notesPromptOf(meetingId),
    setNotesLayout: ({ meetingId, layout }) => {
      this.findMeeting(meetingId);
      this.notesLayouts.set(meetingId, layout);
      this.lastNotesFormat = layout.format;
      return this.notesPromptOf(meetingId);
    },
    saveNotesFile: ({ meetingId, revision, part }) => {
      if (revision !== this.revisionOf(meetingId))
        return { ok: false, reason: 'transcriptChanged' };
      const { parts } = this.notesPromptOf(meetingId);
      if (!parts[part - 1])
        throw new ContractError({ code: 'notFound', message: 'That part does not exist.' });
      const suffix = parts.length > 1 ? `-part-${part}-of-${parts.length}` : '';
      return { ok: true, fileName: `transcript-for-AI-chat${suffix}.txt` };
    },
    pickNotesDocument: ({ purpose }) => ({ ok: true, ...PICKED[purpose] }),
    addChatNotes: ({ meetingId, revision, replies }) => {
      if (revision !== this.revisionOf(meetingId))
        return { ok: false, reason: 'transcriptChanged' };
      const { parts, layout } = this.notesPromptOf(meetingId);
      if (!layout)
        throw new ContractError({ code: 'conflict', message: 'Pick a notes format first.' });
      const read = readReplies(this.transcriptOf(meetingId), parts, replies);
      if (!read.ok) return read;
      const notes: ChatNotes = {
        meetingId,
        addedAt: new Date().toISOString(),
        outdated: false,
        skipped: read.skipped,
        format: layout.format,
        details: this.chatNotes.get(meetingId)?.notes.details ?? {
          location: '',
          facilitator: '',
          noteTaker: '',
          attendees: this.speakersOf(meetingId).map(({ label }) => ({
            name: label,
            initials: initialsOf(label),
            representing: '',
            email: '',
            present: true,
          })),
        },
        lines: read.lines,
      };
      this.chatNotes.set(meetingId, { notes, revision });
      return { ok: true, notes };
    },
    getChatNotes: ({ meetingId }) => {
      this.findMeeting(meetingId);
      return this.chatNotesOf(meetingId);
    },
    updateNotesDetails: ({ meetingId, details }) => {
      this.findMeeting(meetingId);
      const saved = this.chatNotes.get(meetingId);
      if (!saved)
        throw new ContractError({ code: 'notFound', message: 'This meeting has no notes.' });
      this.chatNotes.set(meetingId, { ...saved, notes: { ...saved.notes, details } });
      return this.chatNotesOf(meetingId)!;
    },
    removeChatNote: ({ meetingId, noteId }) => {
      this.findMeeting(meetingId);
      const saved = this.chatNotes.get(meetingId);
      const lines = saved && withoutLine(saved.notes.lines, noteId);
      if (!lines)
        throw new ContractError({ code: 'notFound', message: 'That note no longer exists.' });
      this.chatNotes.set(meetingId, { ...saved, notes: { ...saved.notes, lines } });
      return this.chatNotesOf(meetingId)!;
    },
    saveNotesDocument: ({ meetingId }) => {
      if (!this.chatNotesOf(meetingId))
        throw new ContractError({ code: 'notFound', message: 'This meeting has no notes.' });
      return { fileName: 'meeting-notes.docx' };
    },
    deleteChatNotes: ({ meetingId }) => {
      this.findMeeting(meetingId);
      this.chatNotes.delete(meetingId);
    },

    listMeetings: ({ filter }) =>
      this.library
        .filter((meeting) => matchesMeetingFilter(meeting, filter))
        .toSorted((a, b) => b.startedAt.localeCompare(a.startedAt))
        .map((meeting) => this.listItem(meeting)),
    getMeeting: ({ meetingId }) => this.findMeeting(meetingId),
    retryFinalPass: ({ meetingId }) => {
      const meeting = this.findMeeting(meetingId);
      const retryable =
        meeting.status === 'transcriptionFailed' ||
        meeting.status === 'ready' ||
        meeting.status === 'recovered';
      if (!retryable || !meeting.hasAudio) {
        throw new ContractError({
          code: 'conflict',
          message: 'No meeting with audio is available to re-process.',
        });
      }
      this.updateMeetingStatus(meetingId, {
        status: 'finalPassRunning',
        transcriptionFailure: null,
      });
      this.emit('meetingChanged', this.listItem(this.findMeeting(meetingId)));
      this.emitFinalPassProgress(meetingId, 'queued', 0);
      setTimeout(() => {
        if (this.library.find((item) => item.id === meetingId)?.status === 'finalPassRunning') {
          this.emitFinalPassProgress(meetingId, 'transcribing', 0.5);
        }
      }, 500);
      setTimeout(() => {
        const current = this.library.find((item) => item.id === meetingId);
        if (current?.status !== 'finalPassRunning') return;
        this.updateMeetingStatus(meetingId, { status: 'ready' });
        this.emitFinalPassProgress(meetingId, 'finishing', 1);
        this.emit('meetingChanged', this.listItem(this.findMeeting(meetingId)));
      }, 1000);
    },
    updateMeeting: ({ meetingId, ...patch }) => {
      this.findMeeting(meetingId);
      const title = patch.title?.trim();
      if (patch.title !== undefined && !title) {
        throw new ContractError({ code: 'invalidRequest', message: 'A meeting needs a title.' });
      }
      if (patch.startedAt !== undefined && Number.isNaN(Date.parse(patch.startedAt))) {
        throw new ContractError({ code: 'invalidRequest', message: 'That date is not valid.' });
      }
      this.updateMeetingStatus(meetingId, {
        ...(title !== undefined && { title }),
        ...(patch.startedAt !== undefined && { startedAt: patch.startedAt }),
      });
      return this.findMeeting(meetingId);
    },
    searchMeetings: ({ query, filter }) => {
      const needle = query.toLowerCase();
      return this.library.flatMap((meeting) => {
        if (!matchesMeetingFilter(meeting, filter)) return [];
        const inIndex =
          meeting.title.toLowerCase().includes(needle) || meeting.startedAt.includes(needle);
        const matches = [
          ...(inIndex ? [{ segmentId: null, startMs: null, snippet: null }] : []),
          ...this.textMatches(meeting.id, needle),
        ];
        return matches.length > 0 ? [{ meeting: this.listItem(meeting), matches }] : [];
      });
    },
    deleteMeeting: async ({ meetingId, removeLearnedData }): Promise<DeleteResult> => {
      this.findMeeting(meetingId);
      if (this.armed.delete('deleteSlow')) {
        this.updateMeetingStatus(meetingId, { status: 'deleting' });
        await new Promise((resolve) => setTimeout(resolve, SLOW_DELETE_MS));
      }
      if (this.armed.delete('deleteFails')) {
        return { verified: false, remaining: ['Audio folder'] };
      }
      this.library = this.library.filter((meeting) => meeting.id !== meetingId);
      this.transcripts.delete(meetingId);
      this.summaries.delete(meetingId);
      this.chatNotes.delete(meetingId);
      this.notesLayouts.delete(meetingId);
      this.history.delete(meetingId);
      this.meetingSpeakers.delete(meetingId);
      // The mock does not track which meeting taught each profile or term, so nothing is removed.
      return removeLearnedData
        ? { verified: true, remaining: [], learnedDataRemoved: { profiles: 0, terms: 0 } }
        : { verified: true, remaining: [] };
    },
    openMeetingFolder: () => undefined,
    exportMeeting: ({ meetingId, format }) => {
      const exportId = this.id('export');
      const ok = !this.armed.delete('exportFails');
      const cancelled = this.armed.delete('exportCancelled');
      const { title } = this.findMeeting(meetingId);
      setTimeout(() => {
        if (cancelled) {
          this.emit('exportFinished', {
            exportId,
            meetingId,
            ok: false,
            message: 'Export cancelled.',
            cancelled: true,
          });
          return;
        }
        if (ok) this.savedExports.add(exportId);
        this.emit(
          'exportFinished',
          ok
            ? { exportId, meetingId, ok, fileName: `${title}.${format}` }
            : { exportId, meetingId, ok, message: 'The export could not be saved.' },
        );
      }, 900);
      return { exportId };
    },
    exportAudio: async (request) => {
      const meeting = this.findMeeting(request.meetingId);
      if (!['ready', 'recovered', 'transcriptionFailed'].includes(meeting.status)) {
        return { status: 'failed', message: 'Wait for the recording and processing to finish.' };
      }
      const tracks = (['microphone', 'meeting', 'mixed'] as const).filter(
        (track) => request[track],
      );
      if (tracks.length === 0) {
        return { status: 'failed', message: 'Choose at least one audio file to save.' };
      }
      if (this.audioRun || this.savedAudio.has(request.exportId)) {
        return { status: 'failed', message: 'An audio export is already running.' };
      }
      const run = { id: request.exportId, cancelled: false };
      this.audioRun = run;
      try {
        for (const fraction of [0, 0.25, 0.5, 0.75, 1]) {
          await new Promise((resolve) => setTimeout(resolve, 300));
          if (run.cancelled) return { status: 'cancelled' };
          this.emit('audioExportProgress', { exportId: request.exportId, fraction });
        }
        this.savedAudio.add(request.exportId);
        return {
          status: 'saved',
          fileNames: tracks.map(
            (track) => `${meeting.startedAt.slice(0, 10)} ${meeting.title} - ${track}.wav`,
          ),
        };
      } finally {
        this.audioRun = undefined;
      }
    },
    cancelAudioExport: ({ exportId }) => {
      if (this.audioRun?.id === exportId) this.audioRun.cancelled = true;
    },
    revealAudioExport: ({ exportId }) => {
      if (!this.savedAudio.has(exportId)) {
        throw new ContractError({
          code: 'notFound',
          message: 'The saved audio could not be found.',
        });
      }
    },
    revealExport: ({ exportId }) => {
      if (!this.savedExports.has(exportId)) {
        throw new ContractError({
          code: 'notFound',
          message: 'That export is no longer available.',
        });
      }
    },

    getPrivacyJurisdictions: () => ({
      countries: ['GB', 'DE', 'FR', 'IE'],
      usStates: ['IL', 'TX', 'WA', 'CA', 'CO'],
    }),
    getSharedLibraryNotice: () => null,
    dismissSharedLibraryNotice: () => undefined,
    getSettings: () => this.settings,
    updateSettings: (patch) => {
      this.settings = mergeSettings(this.settings, patch);
      writeStored(SETTINGS_KEY, this.settings);
      return this.settings;
    },
    pickStorageLocation: () => {
      this.settings = { ...this.settings, storageLocation: PICKED_STORAGE_LOCATION };
      writeStored(SETTINGS_KEY, this.settings);
      return this.settings;
    },
    checkModelUpdates: () => MODEL_UPDATES.filter((update) => !this.updatedModels.has(update.role)),
    installModelUpdate: ({ role }) => {
      if (role === 'summary') {
        this.runSummaryDownload();
        return;
      }
      if (
        this.modelUpdateTimers.has(role) ||
        this.updatedModels.has(role) ||
        !MODEL_UPDATES.some((update) => update.role === role)
      ) {
        throw new ContractError({ code: 'conflict', message: 'No new model update is available.' });
      }
      if (this.armed.delete('modelDownloadFails')) {
        this.emitModelProgress(role, 'failed', 0.2, 'The download stopped. Try again.');
        return;
      }
      this.emitModelProgress(role, 'downloading', 0.3);
      const timers = [
        setTimeout(() => this.emitModelProgress(role, 'downloading', 0.7), 700),
        setTimeout(() => this.emitModelProgress(role, 'verifying', 1), 1400),
        setTimeout(() => {
          this.modelUpdateTimers.delete(role);
          this.updatedModels.add(role);
          this.emitModelProgress(role, 'done', 1);
        }, 2100),
      ];
      this.modelUpdateTimers.set(role, timers);
    },
    revertModel: ({ role }) => {
      if (this.modelUpdateTimers.has(role)) {
        throw new ContractError({
          code: 'conflict',
          message: 'Wait for the model update to finish.',
        });
      }
      if (!this.updatedModels.delete(role)) {
        throw new ContractError({ code: 'conflict', message: 'No previous model is available.' });
      }
    },

    getLibraryRecovery: () =>
      this.armed.has('libraryRecovery')
        ? {
            newFolder: 'D:\\Scribe Library (new location)',
            earlierFolder: 'C:\\Users\\You\\Documents\\Scribe Library',
          }
        : null,
    resolveLibraryRecovery: ({ action }) => {
      if (!this.armed.has('libraryRecovery')) {
        throw new ContractError({ code: 'conflict', message: 'There is nothing to recover.' });
      }
      if (action === 'switchToEarlier') this.armed.delete('libraryRecovery');
    },

    answerQuit: () => undefined,

    getSetupStatus: () => {
      const missing = this.armed.has('modelsMissing');
      const denied = this.armed.has('permissionDenied');
      if (missing)
        return {
          models: [
            ...REQUIRED_MODELS.map((model) => ({
              ...model,
              installed: this.requiredInstalled.has(model.version),
            })),
            {
              ...(MODELS.find((model) => model.role === 'summary') as ModelInfo),
              installed: this.summaryInstalled,
            },
          ],
          permissions: { microphone: denied ? 'denied' : 'granted', meetingAudio: 'granted' },
          locationSet: this.settings.location.country !== null,
          complete: false,
        };
      return {
        models: MODELS.map((model) => ({
          ...model,
          installed: model.role === 'summary' ? this.summaryInstalled : !missing,
          version: this.updatedModels.has(model.role)
            ? (MODEL_UPDATES.find((update) => update.role === model.role)?.availableVersion ??
              model.version)
            : model.version,
        })),
        permissions: { microphone: denied ? 'denied' : 'granted', meetingAudio: 'granted' },
        locationSet: this.settings.location.country !== null,
        complete: !missing && !denied,
      };
    },
    startModelDownload: () => this.runDownload(),
    cancelModelDownload: () => {
      this.stopDownload();
      this.stopSummaryDownload();
    },
    requestPermission: ({ permission }) => {
      void permission;
      return this.armed.has('permissionDenied') ? 'denied' : 'granted';
    },

    getPerformanceCheck: () => this.performanceCheck,
    runPerformanceCheck: async () => {
      // A fake PC: fast by default, slow when `slowPc` is armed. The real run takes up to 90 s.
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, 600);
        this.stopCheck = () => {
          clearTimeout(timer);
          reject(
            new ContractError({ code: 'conflict', message: 'The computer check was stopped.' }),
          );
        };
      });
      this.stopCheck = null;
      const slow = this.armed.has('slowPc');
      this.performanceCheck = {
        checkedAt: new Date().toISOString(),
        outcome: slow ? 'slow' : 'ready',
        recommendedQuality: slow ? 'fast' : 'balanced',
        liveText: !slow,
        gpu: slow ? null : true,
        finalThreads: slow ? null : 8,
      };
      return this.performanceCheck;
    },
    cancelPerformanceCheck: () => this.stopCheck?.(),
    getAppInfo: () => (this.armed.has('noModelInfo') ? { ...APP_INFO, models: [] } : APP_INFO),
    getLicenses: () => LICENSES,
    openLogsFolder: () => undefined,
    showMiniWindow: () => undefined,
  };

  private historyOf(meetingId: string) {
    const history = this.history.get(meetingId) ?? { undo: [], redo: [] };
    this.history.set(meetingId, history);
    return history;
  }

  /** Keeps undo from bringing back a state that no longer exists, such as a merged speaker. */
  private rewriteHistory(
    meetingId: string,
    rewrite: (segment: TranscriptSegment) => TranscriptSegment,
  ): void {
    const { undo, redo } = this.historyOf(meetingId);
    for (const edit of [...undo, ...redo]) {
      edit.before = edit.before.map(rewrite);
      edit.after = edit.after.map(rewrite);
    }
  }

  private undoStateOf(meetingId: string) {
    const { undo, redo } = this.historyOf(meetingId);
    return { canUndo: undo.length > 0, canRedo: redo.length > 0 };
  }

  private pushUndo(meetingId: string, edit: TranscriptEdit) {
    const history = this.historyOf(meetingId);
    history.undo.push(edit);
    history.redo = [];
    return this.undoStateOf(meetingId);
  }

  private moveUndo(meetingId: string, direction: 1 | -1) {
    const history = this.historyOf(meetingId);
    const [source, target] =
      direction === -1 ? [history.undo, history.redo] : [history.redo, history.undo];
    const edit = source.pop();
    if (edit) {
      target.push(edit);
      const back = direction === -1;
      if (edit.speakers) {
        const speakers = back ? edit.speakers.before : edit.speakers.after;
        this.changeSpeakers(meetingId, speakers, speakers);
      } else if (back) this.applyEdit(meetingId, edit.after, edit.before);
      else this.applyEdit(meetingId, edit.before, edit.after);
    }
    return this.undoStateOf(meetingId);
  }
}
