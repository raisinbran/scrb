/**
 * Shared data types for the UI/backend contract.
 *
 * Approved by the owner on 2026-10-30. Changes need the owner's approval.
 *
 * Units: every `...Ms` is milliseconds on the meeting timeline (0 = meeting start), except where
 * noted. Every `...At` is an ISO 8601 UTC string.
 */

export type MeetingId = string;
export type SegmentId = string;
export type WordId = string;
export type SpeakerId = string;
export type ProfileId = string;
export type CorrectionId = string;
export type TermId = string;
export type ImportId = string;
export type ExportId = string;
export type SummaryItemId = string;

export type TrackKind = 'microphone' | 'meeting';

// Recording and capture

export type RecordingStatus = 'idle' | 'starting' | 'recording' | 'paused' | 'stopping';

export type PauseReason = 'user' | 'meetingAppExited';

export interface ConfirmedPauseSpan {
  startMs: number;
  endMs: number | null;
  reason: PauseReason;
}

export interface PauseSpansChanged {
  meetingId: MeetingId;
  spans: ConfirmedPauseSpan[];
}

export interface RecordingState {
  status: RecordingStatus;
  /** Null only while `status` is `idle`. */
  meetingId: MeetingId | null;
  /** Recorded time at the moment of this event, excluding paused spans. */
  elapsedMs: number;
  /** Set only while `status` is `paused`. */
  pauseReason: PauseReason | null;
  /** True when the privacy banner must show for this recording. The backend applies the rule. */
  privacyBannerRequired: boolean;
}

export type RecordingWarningKind =
  | 'micSilent'
  | 'lowDisk'
  | 'deviceChanged'
  | 'permissionLost'
  | 'audioMissing'
  | 'bluetoothHandsFreeMic'
  | 'meetingAppExited'
  /** The pause could not be confirmed, so the recording ended. */
  | 'pauseFailed';

export interface RecordingWarning {
  kind: RecordingWarningKind;
  /** Set when the warning concerns one track only. */
  track?: TrackKind;
  message: string;
  /** Meeting time the warning was raised. */
  atMs: number;
}

/** Recording health only. Transcription problems are reported separately by `TranscriptionLag`. */
export interface RecordingHealth {
  level: 'ok' | 'warning' | 'failed';
  warnings: RecordingWarning[];
  diskFreeBytes: number;
}

export type TranscriptionStatus = 'ok' | 'lagging' | 'failed' | 'restarting' | 'off';

export interface TranscriptionLag {
  status: TranscriptionStatus;
  lagMs: number;
}

/** Everything a reloaded UI needs to catch up, so a degraded recording never looks healthy. */
export interface RecordingSnapshot {
  state: RecordingState;
  pauseSpans: ConfirmedPauseSpan[];
  /** Null when nothing has been reported yet, such as while idle. */
  health: RecordingHealth | null;
  transcription: TranscriptionLag | null;
}

export type InputTransport = 'builtIn' | 'usb' | 'bluetooth' | 'bluetoothHandsFree' | 'other';

export interface InputDevice {
  id: string;
  name: string;
  isSystemDefault: boolean;
  transport: InputTransport;
}

/** `whole-computer` is always offered as the fallback source. */
export const WHOLE_COMPUTER_SOURCE_ID = 'whole-computer';

export interface MeetingApp {
  /** Stays the same across restarts of the app it names; it is saved in settings. */
  id: string;
  name: string;
  kind: 'app' | 'browser' | 'wholeComputer';
  isRunning: boolean;
}

export interface SourceSelection {
  /** Null follows the system default microphone. */
  micDeviceId: string | null;
  meetingAppId: string;
}

export interface DeviceChange {
  kind: 'added' | 'removed' | 'defaultChanged';
  device: InputDevice;
  /** Set when a selected mic vanished and the backend fell back to another device. */
  fallbackDevice?: InputDevice;
  /** True when the UI should prompt "Audio device suggestions". */
  suggestSwitch: boolean;
}

export interface LevelMeter {
  /** dBFS, -100 to 0. */
  micDb: number;
  /** dBFS, -100 to 0. Null while the meeting source is not being read. */
  meetingDb: number | null;
}

/** Progress of the mic test. Nothing it hears is kept. */
export interface AudioCheckStatus {
  active: boolean;
  micDevice: InputDevice | null;
  micResult: 'listening' | 'hearing' | 'quiet' | 'noSignal' | 'denied';
  meetingResult: 'listening' | 'hearing' | 'noSignal' | 'denied' | 'notChecked';
  endReason?: 'stopped' | 'timedOut' | 'recordingStarted' | 'deviceLost';
}

// Import

export const IMPORT_AUDIO_EXTENSIONS = ['wav', 'mp3', 'm4a', 'flac', 'opus'] as const;
export type ImportAudioExtension = (typeof IMPORT_AUDIO_EXTENSIONS)[number];

/**
 * A file the user chose in the native picker. The renderer holds a token rather than a path, so
 * a compromised renderer cannot ask the backend to open arbitrary files.
 */
export interface PickedAudioFile {
  /** A successful import consumes this token; pick again after failure. */
  fileToken: string;
  fileName: string;
  sizeBytes: number;
  /** The file's date, used as the meeting's default date. */
  fileDate: string;
}

export type ImportStage = 'queued' | 'decoding' | 'transcribing' | 'diarizing' | 'finishing';

export interface ActiveImport {
  importId: ImportId;
  fileName: string;
  stage: ImportStage;
  fraction: number;
  cancelling: boolean;
}

export interface ImportProgress {
  importId: ImportId;
  fileName: string;
  stage: ImportStage;
  /** 0 to 1 across the whole import. */
  fraction: number;
}

export interface ImportFinished {
  importId: ImportId;
  meetingId: MeetingId;
}

export type FinalPassStage = 'queued' | 'transcribing' | 'diarizing' | 'finishing';

/** Real progress of a meeting's final pass. Fractions never go down within one pass. */
export interface FinalPassProgress {
  meetingId: MeetingId;
  stage: FinalPassStage;
  /** 0 to 1 across the whole final pass. */
  fraction: number;
  /** ISO time the pass started working on this meeting. */
  startedAt: string;
}

/** The import stopped at the user's request. No meeting was created and its files are gone. */
export interface ImportCancelled {
  importId: ImportId;
  fileName: string;
}

export type ImportFailureReason =
  'unreadable' | 'unsupportedFormat' | 'recordingInProgress' | 'diskFull' | 'internal';

export interface ImportFailed {
  importId: ImportId;
  fileName: string;
  reason: ImportFailureReason;
  /** Plain-language reason for the user. */
  message: string;
}

// Meetings and transcript

export type MeetingStatus =
  | 'recording'
  | 'paused'
  | 'finalPassRunning'
  | 'transcriptionFailed'
  | 'ready'
  | 'recovered'
  | 'importing'
  | 'deleting';

export type SummaryState = 'notGenerated' | 'generating' | 'ready' | 'edited' | 'outdated';

/** One row of the library. Comes from the index, so it holds no transcript text. */
export interface MeetingListItem {
  id: MeetingId;
  title: string;
  startedAt: string;
  durationMs: number;
  origin: 'recorded' | 'imported';
  status: MeetingStatus;
  summaryState: SummaryState;
  speakerCount: number;
  /** Latest final-pass progress, present only while the final pass is queued or running. */
  finalPassProgress?: FinalPassProgress;
}

export interface MeetingDetail extends MeetingListItem {
  /** True only while app-owned audio exists and has not been deleted. */
  hasAudio: boolean;
  /** Allowlisted user-safe failure reason, never model output or paths. */
  transcriptionFailure?: string | null;
  /** Paused and missing spans, in timeline order. */
  gaps: TimelineGap[];
  /** Set on a recovered meeting: where the recording ended. */
  recoveredEndMs?: number;
}

export interface TimelineGap {
  /** `possiblyMissing` is a low-confidence mark, such as a headset changing modes. */
  kind: 'paused' | 'audioMissing' | 'possiblyMissing' | 'computerAsleep';
  track: TrackKind | 'both';
  startMs: number;
  endMs: number;
}

export interface Speaker {
  id: SpeakerId;
  /** "You", "Speaker 2" or a profile name. */
  label: string;
  kind: 'you' | 'unknown' | 'named';
  profileId: ProfileId | null;
  /** True when the final pass could not safely match this named speaker. Missing means false. */
  needsManualResolution?: boolean;
}

/** The backend decides this state. The UI only styles it. */
export type WordState = 'provisional' | 'final' | 'corrected';

export interface TranscriptWord {
  id: WordId;
  /** The text to display. A user correction already won here; the model's text stays backend-side. */
  text: string;
  startMs: number;
  endMs: number;
  state: WordState;
  correctionId: CorrectionId | null;
}

export interface TranscriptSegment {
  id: SegmentId;
  speakerId: SpeakerId;
  track: TrackKind;
  startMs: number;
  endMs: number;
  words: TranscriptWord[];
}

/** Change events are small. For replace, remove removedSegmentIds before upserting by ID. */
export type TranscriptChange =
  | { kind: 'append'; segments: TranscriptSegment[] }
  | { kind: 'replace'; segments: TranscriptSegment[]; removedSegmentIds: SegmentId[] }
  | { kind: 'realign'; words: Pick<TranscriptWord, 'id' | 'startMs' | 'endMs'>[] };

export interface TranscriptChanged {
  meetingId: MeetingId;
  /**
   * Counted per meeting: increases by one per change to that meeting's transcript, and never
   * resets. A skipped value means the UI must reload the range. Values from two meetings are
   * unrelated, so a UI that switches meetings starts again from the page's `revision`.
   */
  revision: number;
  change: TranscriptChange;
  /** Speakers that are new or changed by this event. */
  speakers: Speaker[];
}

export interface TranscriptPage {
  meetingId: MeetingId;
  /** This meeting's revision; see `TranscriptChanged`. */
  revision: number;
  totalSegments: number;
  totalWords: number;
  /** Segments `offset` to `offset + limit`, by timeline order. */
  segments: TranscriptSegment[];
  speakers: Speaker[];
  /** Words the current switches hide, and words they would hide if both were on. */
  hiddenCounts?: HiddenWordCounts;
  hideableCounts?: HiddenWordCounts;
}

export interface HiddenWordCounts {
  fillers: number;
  repeats: number;
}

export interface WordRange {
  firstWordId: WordId;
  lastWordId: WordId;
}

export interface UndoState {
  canUndo: boolean;
  canRedo: boolean;
}

export interface PlaybackPosition {
  meetingId: MeetingId;
  positionMs: number;
  isPlaying: boolean;
}

// Speakers

export interface ProfileUndoState extends UndoState {
  nextUndo: 'rename' | 'merge' | null;
  nextRedo: 'rename' | 'merge' | null;
}

export interface VoiceProfile {
  id: ProfileId;
  /** Null until the user names it. */
  name: string | null;
  meetingCount: number;
  lastHeardAt: string;
}

/** One passage that sounds like a voice profile, from a meeting whose audio is still saved. */
export interface ProfileClip {
  meetingId: MeetingId;
  meetingTitle: string;
  date: string;
  startMs: number;
  endMs: number;
  /** The track the passage was spoken on; the preview plays only this one. */
  track: TrackKind;
  text: string;
}

export type SpeakerTarget =
  | { kind: 'meetingSpeaker'; meetingId: MeetingId; speakerId: SpeakerId }
  | { kind: 'profile'; profileId: ProfileId };

export type SpeakerMerge =
  | { kind: 'meetingSpeakers'; meetingId: MeetingId; from: SpeakerId; into: SpeakerId }
  | { kind: 'profiles'; from: ProfileId; into: ProfileId };

export interface SpeakerSuggestion {
  meetingId: MeetingId;
  speakerId: SpeakerId;
  profileId: ProfileId;
  profileName: string;
}

// Vocabulary

export interface VocabularyHistoryEntry {
  at: string;
  action: 'created' | 'edited' | 'disabled' | 'enabled' | 'misheardAdded';
  detail: string;
}

export interface VocabularyTerm {
  id: TermId;
  term: string;
  misheard: string[];
  /** Surrounding words the backend uses for context-aware fixes. */
  contexts: string[];
  enabled: boolean;
  history: VocabularyHistoryEntry[];
}

export type VocabularyTermPatch = Partial<Pick<VocabularyTerm, 'term' | 'misheard' | 'enabled'>>;

/** A repeated correction offered as vocabulary. `id` is the representative correction's id. */
export interface VocabularySuggestion {
  id: string;
  term: string;
  misheard: string[];
  correctionCount: number;
  meetingCount: number;
}

export interface VocabularyUndoState {
  canUndo: boolean;
  canRedo: boolean;
}

// Summary

export type SummaryLength = 'brief' | 'full';

/** Whether the meeting agreed the action. It says nothing about whether the action was done. */
export type ActionStatus = 'agreed' | 'proposed' | 'unconfirmed';

/** Fields every summary item shares. */
export interface SummaryItemEvidence {
  /** Where else a merged duplicate was raised. */
  alsoAtMs: number[];
  /** The transcript barely supports this item, or another item contradicts it. */
  needsReview: boolean;
  edited: boolean;
}

/**
 * A null owner or deadline shows as "Not specified", or as "Unconfirmed" when its flag is set: the
 * meeting named someone or a date, but not clearly enough to state.
 */
export interface ActionItem extends SummaryItemEvidence {
  id: SummaryItemId;
  action: string;
  owner: string | null;
  ownerUnconfirmed: boolean;
  deadline: string | null;
  deadlineUnconfirmed: boolean;
  status: ActionStatus;
  sourceMs: number;
}

export type DecisionStatus = 'decided' | 'proposed' | 'tentativelyAgreed' | 'unresolved';

export type ImpactArea =
  'scope' | 'schedule' | 'cost' | 'risk' | 'deliverables' | 'technicalApproach';

export interface DecisionItem extends SummaryItemEvidence {
  id: SummaryItemId;
  decision: string;
  status: DecisionStatus;
  impactArea: ImpactArea | null;
  sourceMs: number;
}

export interface OpenQuestion extends SummaryItemEvidence {
  id: SummaryItemId;
  question: string;
  sourceMs: number | null;
}

export interface NarrativeSection {
  id: SummaryItemId;
  heading: string | null;
  text: string;
  edited: boolean;
}

export interface MeetingSummaryDoc {
  meetingId: MeetingId;
  state: SummaryState;
  generatedAt: string | null;
  /** A length is null until generated. Both lengths share the tables below. */
  narrative: Record<SummaryLength, NarrativeSection[] | null>;
  actionItems: ActionItem[];
  decisions: DecisionItem[];
  openQuestions: OpenQuestion[];
  /** Parts of the meeting the summary could not read. Always shown. */
  warnings: string[];
  /** True with state `outdated` when the transcript was re-processed after the summary was made. */
  outdatedByReprocess?: boolean;
}

export type SummaryItemUpdate =
  | { kind: 'narrative'; item: NarrativeSection }
  | { kind: 'actionItem'; item: ActionItem }
  | { kind: 'decision'; item: DecisionItem }
  | { kind: 'openQuestion'; item: OpenQuestion }
  | {
      kind: 'add';
      collection: 'actionItems';
      item: Omit<ActionItem, 'id' | keyof SummaryItemEvidence>;
    }
  | {
      kind: 'add';
      collection: 'decisions';
      item: Omit<DecisionItem, 'id' | keyof SummaryItemEvidence>;
    }
  | {
      kind: 'add';
      collection: 'openQuestions';
      item: Omit<OpenQuestion, 'id' | keyof SummaryItemEvidence | 'sourceMs'> & {
        sourceMs: number;
      };
    }
  | {
      kind: 'remove';
      collection: 'actionItems' | 'decisions' | 'openQuestions';
      itemId: SummaryItemId;
    };

export type SummaryStage = 'extracting' | 'coverageCheck' | 'writing' | 'done' | 'failed';

export interface SummaryProgress {
  meetingId: MeetingId;
  stage: SummaryStage;
  /** 0 to 1 across the whole run. */
  fraction: number;
  /** Plain-language reason, set when `stage` is `failed`. */
  message?: string;
}

// Meeting notes from the user's own AI chat

/**
 * `minutes`: what each person said, under the meeting's agenda. `topics`: under topics that the AI picks.
 * `decisions`: only decisions, actions and open points.
 */
export type NotesFormat = 'minutes' | 'topics' | 'decisions';

export interface NotesLayout {
  format: NotesFormat;
  /** The agenda the user chose or pasted, used by `minutes`. It may be empty. */
  agenda: string;
}

/** One transcript file for the user to attach, and the message to paste with it. Line numbers start at 1 and run through the whole meeting. */
export interface NotesPromptPart {
  part: number;
  total: number;
  firstLine: number;
  lastLine: number;
  /** The lowest ChatGPT level to suggest for a file this long. */
  level: 'instant' | 'medium';
  message: string;
}

export interface NotesPrompt {
  meetingId: MeetingId;
  /** The transcript revision the parts were made from; `addChatNotes` sends it back. */
  revision: number;
  /** This meeting's own, else the format picked last. Null until a format was picked once. */
  layout: NotesLayout | null;
  /** Empty while `layout` is null. */
  parts: NotesPromptPart[];
}

/** One line of the notes, in reading order. Level 0 is a numbered item and 3 is the deepest. */
export interface ChatNotesLine {
  id: string;
  /** `agenda`: the agenda's own words. `topic`: a title the AI added. `note`: what was said. */
  kind: 'agenda' | 'topic' | 'note';
  level: number;
  text: string;
  /** Where a `note` was said. Null for the other kinds. */
  sourceMs: number | null;
  /** Names and numbers in `text` that the cited lines do not contain. Empty does not mean the note is right. */
  missing: string[];
}

export interface NotesAttendee {
  name: string;
  /** What the notes call them. Empty for someone who did not speak. */
  initials: string;
  representing: string;
  email: string;
  present: boolean;
}

/** What the top of the notes says and the recording does not. Unknown fields are empty. */
export interface NotesDetails {
  location: string;
  facilitator: string;
  noteTaker: string;
  attendees: NotesAttendee[];
}

/** `transcriptChanged`: nothing was saved, because the file would not match the revision asked for. */
export type SaveNotesFileResult =
  { ok: true; fileName: string } | { ok: false; reason: 'transcriptChanged' };

/** `text` keeps the document's numbering and indentation. `tooLong`: more text than the calls for this purpose accept. */
export type PickNotesDocumentResult =
  | { ok: true; fileName: string; text: string }
  | { ok: false; fileName: string; reason: 'unreadable' | 'empty' | 'tooLong' };

/** An unchecked draft: nothing here shows that the transcript supports a note. */
export interface ChatNotes {
  meetingId: MeetingId;
  addedAt: string;
  /** The transcript changed after the notes were added. */
  outdated: boolean;
  /** Rows of the replies that could not be used. */
  skipped: number;
  format: NotesFormat;
  details: NotesDetails;
  lines: ChatNotesLine[];
}

/** On failure nothing is saved and earlier notes are kept. */
export type AddChatNotesResult =
  | { ok: true; notes: ChatNotes }
  | { ok: false; reason: 'unreadable' | 'nothingUsable'; part: number }
  | { ok: false; reason: 'transcriptChanged' };

// Library

export interface MeetingFilter {
  origin?: MeetingListItem['origin'];
  /** Inclusive bounds by the user's local calendar day, not UTC midnight. */
  from?: string;
  to?: string;
}

export interface SearchMatch {
  segmentId: SegmentId | null;
  startMs: number | null;
  /** Null for a title or date match. */
  snippet: string | null;
}

export interface SearchResult {
  meeting: MeetingListItem;
  matches: SearchMatch[];
}

export interface DeleteResult {
  /** False when the post-delete check found something left. */
  verified: boolean;
  /** Plain-language names of anything left behind. */
  remaining: string[];
  /** Present only when learned data was removed on request. Items other meetings also support are kept. */
  learnedDataRemoved?: { profiles: number; terms: number };
}

export type MeetingFolder = 'meeting' | 'audio' | 'exports';

export type ExportContent = 'transcript' | 'summary' | 'both';
export type ExportFormat = 'docx' | 'pdf' | 'vtt';

export interface TranscriptExportOptions {
  title: boolean;
  date: boolean;
  duration: boolean;
  speakerNames: boolean;
  timestamps: boolean;
  showCorrections: boolean;
  /** Absent means follow the Settings switch. Affects this export only. */
  hideFillerWords?: boolean;
  hideRepeatedWords?: boolean;
}

/** The action-item and decision tables are always included, so they have no option. */
export interface SummaryExportOptions {
  length: SummaryLength;
  openQuestions: boolean;
  sourceTimestamps: boolean;
}

export interface ExportRequest {
  meetingId: MeetingId;
  content: ExportContent;
  format: ExportFormat;
  transcript: TranscriptExportOptions;
  summary: SummaryExportOptions;
}

/** Original audio saved as WAV files: one per chosen track, plus an optional mix of both. */
export interface AudioExportRequest {
  /** Fresh opaque id from the renderer, so progress and cancel work before the call returns. */
  exportId: ExportId;
  meetingId: MeetingId;
  format: 'wav';
  microphone: boolean;
  meeting: boolean;
  mixed: boolean;
}

/** `failed` carries a message fit to show the user. The main process picks the folder; requests never carry paths. */
export type AudioExportResult =
  | { status: 'saved'; fileNames: string[] }
  | { status: 'cancelled' }
  | { status: 'failed'; message: string };

export interface AudioExportProgress {
  exportId: ExportId;
  /** 0 to 1. */
  fraction: number;
}

export type ExportFinished =
  | { exportId: ExportId; meetingId: MeetingId; ok: true; fileName: string }
  | {
      exportId: ExportId;
      meetingId: MeetingId;
      ok: false;
      message: string;
      /** The user closed the save dialog: not a failure, show no error. */
      cancelled?: true;
    };

// Settings and models

export type ThemeSetting = 'light' | 'dark' | 'system';
export type AudioPreset = 'voiceIsolation' | 'studio' | 'custom';
export type NoiseSuppression = 'off' | 'standard' | 'strong';
export type TranscriptionQuality = 'fast' | 'balanced' | 'accurate';

/** What the computer benchmark found. Read-only; the app applies the measured settings itself. */
export interface PerformanceCheckSummary {
  /** ISO date and time of the run. */
  checkedAt: string;
  /** A slow PC is only recommended Fast with live text off. */
  outcome: 'ready' | 'slow';
  recommendedQuality: TranscriptionQuality;
  /** Whether the PC can keep up with live text on both tracks. */
  liveText: boolean;
  /** Whether the GPU was clearly faster; null when it was not measured. */
  gpu: boolean | null;
  /** Threads chosen for the final pass; null when not measured. */
  finalThreads: number | null;
}
export type AutoDeletePeriod = '15d' | '30d' | '60d' | '90d' | '180d' | '1y' | 'never';
export type AutoDeleteScope = 'audioOnly' | 'wholeMeeting';

export interface AudioSettings extends SourceSelection {
  preset: AudioPreset;
  /** -100 to 0 dB, or `auto`. Sets what the transcriber treats as speech; never cuts recorded audio. */
  inputSensitivityDb: number | 'auto';
  noiseSuppression: NoiseSuppression;
  echoCancellation: boolean;
  automaticGainControl: boolean;
  advancedVoiceActivity: boolean;
  bypassSystemInputProcessing: boolean;
  noAudioWarning: boolean;
  deviceSuggestions: boolean;
}

export interface AppSettings {
  audio: AudioSettings;
  transcriptionQuality: TranscriptionQuality;
  summaryDefaultLength: SummaryLength;
  storageLocation: string;
  autoDelete: { period: AutoDeletePeriod; scope: AutoDeleteScope };
  /** ISO 3166-1 alpha-2 country and, in the US, a two-letter state. Null until first launch. */
  location: { country: string | null; usState: string | null };
  theme: ThemeSetting;
  transcriptFontPx: number;
  /** Learn each speaker's voice from new recordings so the Speakers page can recognize them. */
  voiceProfiles: boolean;
  /** Hide "um", "uh" and similar in saved transcripts, search and exports. Text only. */
  hideFillerWords: boolean;
  /** Collapse an immediately repeated short word ("I I think") in saved transcripts. */
  hideRepeatedWords: boolean;
}

/** Top-level keys are shallow-merged; `audio`, `autoDelete` and `location` merge one level down. */
export type SettingsPatch = Partial<Omit<AppSettings, 'audio' | 'autoDelete' | 'location'>> & {
  audio?: Partial<AudioSettings>;
  autoDelete?: Partial<AppSettings['autoDelete']>;
  location?: Partial<AppSettings['location']>;
};

export type ModelRole = 'liveSpeech' | 'finalSpeech' | 'speaker' | 'summary';

export interface ModelInfo {
  role: ModelRole;
  name: string;
  version: string;
  installed: boolean;
  sizeBytes: number;
}

export interface ModelUpdate {
  role: ModelRole;
  currentVersion: string;
  availableVersion: string;
  sizeBytes: number;
  /** True when this speaker-model update would invalidate voice profiles. */
  invalidatesVoiceProfiles: boolean;
}

export interface ModelDownloadProgress {
  role: ModelRole;
  modelName: string;
  state: 'downloading' | 'verifying' | 'done' | 'failed';
  bytesDone: number;
  bytesTotal: number;
  /** Bytes finished across every model of this download run, for one overall bar. */
  overallBytesDone?: number;
  overallBytesTotal?: number;
  /** Set with `failed`: why, so the screen can offer the right next step. */
  reason?: ModelDownloadFailure;
  message?: string;
}

export type ModelDownloadFailure =
  'offline' | 'checksum' | 'size' | 'diskSpace' | 'insecure' | 'http';

export type PermissionKind = 'microphone' | 'meetingAudio';
/** `unknown`: the OS offers no way to read it, as with System Audio Recording on macOS. */
export type PermissionState = 'notDetermined' | 'granted' | 'denied' | 'unknown';

/** Set only when the app started without a library because a moved library's new folder is missing or incomplete. */
export interface LibraryRecovery {
  /** The folder the app was moved to and could not use. */
  newFolder: string;
  /** The retained earlier library, or null when none is recorded. */
  earlierFolder: string | null;
}

export type LibraryRecoveryAction = 'switchToEarlier' | 'tryAgain' | 'openEarlierFolder';

/** Asked before a quit that would interrupt work: what is running right now. */
export interface QuitQuestion {
  id: string;
  recording: boolean;
  finalPass: boolean;
  importing: boolean;
  /** Startup is still checking the library or finishing interrupted work. */
  recovering: boolean;
}

/** `shown` says the window displays the question; the other two are the person's choice. */
export type QuitAnswer = 'shown' | 'stay' | 'quit';

export interface SetupStatus {
  models: ModelInfo[];
  permissions: Record<PermissionKind, PermissionState>;
  locationSet: boolean;
  complete: boolean;
}

// Help

export interface AppInfo {
  name: string;
  version: string;
  buildDate: string;
  copyright: string;
  storageStatement: string;
  /** Empty until models are downloaded, which the About screen shows as unavailable. */
  models: ModelInfo[];
}

export interface LicenseEntry {
  name: string;
  version: string;
  license: string;
  text: string;
}
