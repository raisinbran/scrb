/**
 * The typed UI/backend contract: every call and event the UI may use.
 *
 * Approved by the owner on 2026-10-30. Changes need the owner's approval.
 *
 * Entries tagged `@addition` are not in the UI Specification's contract table. They are proposed
 * because a listed screen cannot work without them; `README.md` gives the reason for each.
 */

import type {
  AddChatNotesResult,
  ChatNotes,
  NotesDetails,
  NotesLayout,
  NotesPrompt,
  PickNotesDocumentResult,
  SaveNotesFileResult,
  ActiveImport,
  AppInfo,
  PauseSpansChanged,
  AppSettings,
  PerformanceCheckSummary,
  AudioCheckStatus,
  DeleteResult,
  DeviceChange,
  ExportFinished,
  ExportId,
  ExportRequest,
  AudioExportRequest,
  AudioExportResult,
  AudioExportProgress,
  ImportCancelled,
  ImportFailed,
  ImportFinished,
  ImportId,
  FinalPassProgress,
  ImportProgress,
  InputDevice,
  LevelMeter,
  LicenseEntry,
  MeetingApp,
  MeetingDetail,
  MeetingFilter,
  MeetingFolder,
  MeetingId,
  MeetingListItem,
  MeetingSummaryDoc,
  ModelDownloadProgress,
  ModelRole,
  ModelUpdate,
  PermissionKind,
  PermissionState,
  PickedAudioFile,
  PlaybackPosition,
  ProfileId,
  ProfileClip,
  ProfileUndoState,
  RecordingHealth,
  RecordingSnapshot,
  RecordingState,
  SearchResult,
  SettingsPatch,
  LibraryRecovery,
  LibraryRecoveryAction,
  QuitAnswer,
  QuitQuestion,
  SetupStatus,
  SourceSelection,
  SpeakerId,
  SpeakerMerge,
  SpeakerSuggestion,
  SpeakerTarget,
  SummaryItemUpdate,
  SummaryLength,
  SummaryProgress,
  TermId,
  TrackKind,
  TranscriptChanged,
  TranscriptPage,
  TranscriptionLag,
  UndoState,
  VocabularySuggestion,
  VocabularyTerm,
  VocabularyTermPatch,
  VocabularyUndoState,
  VoiceProfile,
  WordRange,
} from './types.ts';

/** Maps each call name to its request and response. */
export interface BackendCalls {
  // Session
  startRecording: { request: { title?: string }; response: { meetingId: MeetingId } };
  pauseRecording: { request: void; response: void };
  resumeRecording: { request: void; response: void };
  stopRecording: { request: void; response: void };
  /** @addition */
  getRecordingSnapshot: { request: void; response: RecordingSnapshot };

  // Import
  /** @addition */
  pickAudioFile: { request: void; response: PickedAudioFile | null };
  importAudioFile: {
    request: { fileToken: string; buildVoiceProfiles: boolean };
    response: { importId: ImportId; privacyBannerRequired: boolean };
  };
  /**
   * Asks a running import to stop. Every import ends in exactly one of `importFinished`,
   * `importFailed` or `importCancelled`, and only the last means no meeting exists. Cancelling an
   * import that already ended, or cancelling twice, does nothing. An id that never existed is
   * `notFound`.
   */
  cancelImport: { request: { importId: ImportId }; response: void };
  listImports: { request: void; response: ActiveImport[] };

  // Devices
  listInputDevices: { request: void; response: InputDevice[] };
  listMeetingApps: { request: void; response: MeetingApp[] };
  selectSources: { request: SourceSelection; response: void };

  /**
   * @addition
   * Runs the mic test while idle; `conflict` during a recording. `startRecording` ends it at once.
   * It ends by itself after 2 minutes. No meeting, file or index entry is created.
   */
  startAudioCheck: { request: { sources: SourceSelection }; response: void };
  /** @addition */
  stopAudioCheck: { request: void; response: void };

  // Transcript
  /** @addition */
  getTranscript: {
    request: { meetingId: MeetingId; offset: number; limit: number };
    response: TranscriptPage;
  };
  getUndoState: { request: { meetingId: MeetingId }; response: UndoState };
  applyCorrection: {
    request: {
      meetingId: MeetingId;
      range: WordRange;
      text: string;
      remember: boolean;
      /** Also corrects every other identical wording in this transcript, as one undo step. */
      applyToAll?: boolean;
    };
    response: UndoState;
  };
  reassignSpeaker: {
    request: { meetingId: MeetingId; range: WordRange; speakerId: SpeakerId };
    response: UndoState;
  };
  undo: { request: { meetingId: MeetingId }; response: UndoState };
  redo: { request: { meetingId: MeetingId }; response: UndoState };
  seekAudio: { request: { meetingId: MeetingId; positionMs: number }; response: void };
  /** @addition */
  pauseAudio: { request: { meetingId: MeetingId }; response: void };
  /**
   * @addition
   * Speed of the playback clock, from 0.25 to 2 (1 is normal). Applies to the playing meeting and
   * to later `seekAudio` calls until changed. The position events stay in recording time.
   */
  setPlaybackRate: { request: { meetingId: MeetingId; rate: number }; response: void };
  /**
   * @addition
   * Short-lived `scribe-media:` URLs for at most one sealed chunk per track at or after
   * `positionMs`, during the playback `seekAudio` started. Never a file path. `nextPositionMs` is
   * the next playable boundary, skipping gaps; null when no more saved audio follows.
   */
  getPlaybackMedia: {
    request: { meetingId: MeetingId; positionMs: number };
    response: {
      chunks: Array<{ track: TrackKind; startMs: number; endMs: number; url: string }>;
      nextPositionMs: number | null;
    };
  };

  // Speakers
  /** @addition */
  listProfiles: { request: void; response: VoiceProfile[] };
  /**
   * @addition
   * Up to three short single-voice passages for a profile, chosen from its meetings whose audio
   * still exists. No audio, path or URL: playback goes through `getPlaybackMedia`. Empty when
   * nothing qualifies.
   */
  getProfileClips: { request: { profileId: ProfileId }; response: { clips: ProfileClip[] } };
  getProfileUndoState: { request: void; response: ProfileUndoState };
  undoProfileChange: { request: void; response: ProfileUndoState };
  redoProfileChange: { request: void; response: ProfileUndoState };
  listSpeakerSuggestions: { request: { meetingId?: MeetingId }; response: SpeakerSuggestion[] };
  renameSpeaker: { request: { target: SpeakerTarget; name: string }; response: void };
  mergeSpeakers: { request: SpeakerMerge; response: void };
  /** @addition */
  splitSpeaker: {
    request: { meetingId: MeetingId; range: WordRange; newLabel: string };
    response: { speakerId: SpeakerId };
  };
  deleteProfile: { request: { profileId: ProfileId }; response: void };
  /** @addition */
  answerSpeakerSuggestion: {
    request: {
      meetingId: MeetingId;
      speakerId: SpeakerId;
      profileId: ProfileId;
      accepted: boolean;
    };
    response: void;
  };

  // Vocabulary
  listTerms: { request: void; response: VocabularyTerm[] };
  updateTerm: { request: { id: TermId; patch: VocabularyTermPatch }; response: VocabularyTerm };
  deleteTerm: { request: { id: TermId }; response: void };
  listVocabularySuggestions: { request: void; response: VocabularySuggestion[] };
  answerVocabularySuggestion: { request: { id: string; accepted: boolean }; response: void };
  getVocabularyUndoState: { request: void; response: VocabularyUndoState };
  undoVocabulary: { request: void; response: VocabularyUndoState };
  redoVocabulary: { request: void; response: VocabularyUndoState };

  // Summary
  /** @addition */
  getSummary: { request: { meetingId: MeetingId }; response: MeetingSummaryDoc };
  generateSummary: { request: { meetingId: MeetingId; length: SummaryLength }; response: void };
  /**
   * Stops a running summary. The run ends with `summaryProgress` stage `failed` ("Summary
   * cancelled.") and the previous summary is untouched. Cancelling a run that already ended, or
   * cancelling twice, does nothing.
   */
  cancelSummary: { request: { meetingId: MeetingId }; response: void };
  updateSummaryItem: {
    request: { meetingId: MeetingId; update: SummaryItemUpdate };
    response: MeetingSummaryDoc;
  };

  // Meeting notes from the user's own AI chat
  /** @addition The text to paste into the AI chat. `conflict` while the final transcript is not ready or has no text. */
  getNotesPrompt: { request: { meetingId: MeetingId }; response: NotesPrompt };
  /** @addition Keeps the format and agenda with the meeting, and the format as the one picked last. */
  setNotesLayout: {
    request: { meetingId: MeetingId; layout: NotesLayout };
    response: NotesPrompt;
  };
  /**
   * @addition Saves one part's transcript file in the meeting's exports folder, replacing an earlier one, and
   * shows it in the system file manager. A part that does not exist gives `notFound`.
   */
  saveNotesFile: {
    request: { meetingId: MeetingId; revision: number; part: number };
    response: SaveNotesFileResult;
  };
  /**
   * @addition Asks for one document (Word, PDF, saved email, web page or text) and returns its text, with its
   * numbering and indentation. Nothing is saved. Null when the user cancels.
   */
  pickNotesDocument: {
    request: { purpose: 'agenda' | 'reply' };
    response: PickNotesDocumentResult | null;
  };
  /** @addition Reads one reply per part, in order, and replaces the meeting's notes. Their details are kept. */
  addChatNotes: {
    request: { meetingId: MeetingId; revision: number; replies: string[] };
    response: AddChatNotesResult;
  };
  /** @addition */
  getChatNotes: { request: { meetingId: MeetingId }; response: ChatNotes | null };
  /** @addition */
  updateNotesDetails: {
    request: { meetingId: MeetingId; details: NotesDetails };
    response: ChatNotes;
  };
  /** @addition Lines below the removed one stay and move up a level. Agenda lines cannot be removed. */
  removeChatNote: { request: { meetingId: MeetingId; noteId: string }; response: ChatNotes };
  /** @addition Asks where to save the notes as a Word file. Null when the user cancels, `notFound` without notes. */
  saveNotesDocument: { request: { meetingId: MeetingId }; response: { fileName: string } | null };
  /** @addition Deletes the notes and their details; the agenda stays. Does nothing when there are none. */
  deleteChatNotes: { request: { meetingId: MeetingId }; response: void };

  // Library
  listMeetings: { request: { filter?: MeetingFilter }; response: MeetingListItem[] };
  /** @addition */
  getMeeting: { request: { meetingId: MeetingId }; response: MeetingDetail };
  /** Re-runs the final pass: retries a failed one, or re-processes a finished meeting that still has audio. */
  retryFinalPass: { request: { meetingId: MeetingId }; response: void };
  /** @addition */
  updateMeeting: {
    request: { meetingId: MeetingId; title?: string; startedAt?: string };
    response: MeetingDetail;
  };
  searchMeetings: { request: { query: string; filter?: MeetingFilter }; response: SearchResult[] };
  deleteMeeting: {
    /** `removeLearnedData` true also removes voice profiles and vocabulary terms this meeting alone supports. Absent or false keeps them. */
    request: { meetingId: MeetingId; removeLearnedData?: boolean };
    response: DeleteResult;
  };
  openMeetingFolder: { request: { meetingId: MeetingId; folder: MeetingFolder }; response: void };
  exportMeeting: { request: ExportRequest; response: { exportId: ExportId } };
  /** Shows the file this run saved for `exportId` in the system file manager. Unknown id gives `notFound`. */
  revealExport: { request: { exportId: ExportId }; response: void };
  /** @addition Saves the meeting's original audio as WAV files in a folder the user picks. Resolves when finished. */
  exportAudio: { request: AudioExportRequest; response: AudioExportResult };
  /** @addition Stops the audio export with this id; saves nothing. Unknown or finished id does nothing. */
  cancelAudioExport: { request: { exportId: ExportId }; response: void };
  /** @addition Shows the first file the audio export saved in the system file manager. Unknown id gives `notFound`. */
  revealAudioExport: { request: { exportId: ExportId }; response: void };

  // Settings
  getPrivacyJurisdictions: { request: void; response: { countries: string[]; usStates: string[] } };
  /** @addition Read the current library's non-blocking shared-folder notice, if any. */
  getSharedLibraryNotice: { request: void; response: string | null };
  /** @addition Persist dismissal of the current library's shared-folder notice. */
  dismissSharedLibraryNotice: { request: void; response: void };
  getSettings: { request: void; response: AppSettings };
  updateSettings: { request: SettingsPatch; response: AppSettings };
  /** @addition */
  pickStorageLocation: { request: void; response: AppSettings };
  /** @addition The last computer benchmark result for this PC, or null when none is current. */
  getPerformanceCheck: { request: void; response: PerformanceCheckSummary | null };
  /** @addition Times this PC and saves the result. Refused with `conflict` while recording, processing or importing. */
  runPerformanceCheck: { request: void; response: PerformanceCheckSummary };
  /** @addition Stops a running benchmark; saves nothing. */
  cancelPerformanceCheck: { request: void; response: void };
  checkModelUpdates: { request: void; response: ModelUpdate[] };
  /** @addition */
  installModelUpdate: { request: { role: ModelRole }; response: void };
  revertModel: { request: { role: ModelRole }; response: void };

  // Setup
  /** @addition The blocked-start recovery, or null in a normal run. */
  getLibraryRecovery: { request: void; response: LibraryRecovery | null };
  /** @addition `switchToEarlier` verifies the earlier library, points the app at it and restarts; `tryAgain` restarts; `openEarlierFolder` shows it in the file manager. Nothing is deleted. Refused with `conflict` when there is no recovery or the earlier library does not verify. */
  resolveLibraryRecovery: { request: { action: LibraryRecoveryAction }; response: void };
  /** @addition Answers `quitAsked`. Refused with `conflict` when that question is no longer open. */
  answerQuit: { request: { id: string; answer: QuitAnswer }; response: void };
  /** @addition */
  getSetupStatus: { request: void; response: SetupStatus };
  /** @addition */
  startModelDownload: { request: void; response: void };
  /** @addition Stops a running model download and keeps the partial files so a retry resumes. Idle or repeated: does nothing. */
  cancelModelDownload: { request: void; response: void };
  /** @addition */
  requestPermission: { request: { permission: PermissionKind }; response: PermissionState };

  // Help
  getAppInfo: { request: void; response: AppInfo };
  getLicenses: { request: void; response: LicenseEntry[] };
  openLogsFolder: { request: void; response: void };

  // Mini window
  /** @addition Shows the mini window again after the user hid it, without taking the keyboard. */
  showMiniWindow: { request: void; response: void };
}

/** Maps each event name to its payload. */
export interface BackendEvents {
  // Session
  recordingStateChanged: RecordingState;
  pauseSpansChanged: PauseSpansChanged;
  recordingHealth: RecordingHealth;

  // Import
  importProgress: ImportProgress;
  importFinished: ImportFinished;
  importFailed: ImportFailed;
  /** @addition */
  importCancelled: ImportCancelled;

  /** @addition */
  finalPassProgress: FinalPassProgress;

  // Devices
  deviceChanged: DeviceChange;
  levelMeter: LevelMeter;
  /** @addition */
  audioCheck: AudioCheckStatus;

  // Transcript
  transcriptChanged: TranscriptChanged;
  transcriptionLag: TranscriptionLag;
  /** @addition */
  playbackPosition: PlaybackPosition;

  // Speakers
  speakerSuggestion: SpeakerSuggestion;

  // Summary
  summaryProgress: SummaryProgress;
  summaryOutdated: { meetingId: MeetingId };

  // Library
  exportFinished: ExportFinished;
  /** @addition */
  audioExportProgress: AudioExportProgress;
  meetingChanged: MeetingListItem;

  // Settings
  modelDownloadProgress: ModelDownloadProgress;

  // Mini window
  /** @addition The user hid the mini window (true) or it is back (false). */
  miniWindowHiddenChanged: { hidden: boolean };

  // Quitting
  /** @addition Sent to the main window only. Without a `shown` answer within 2 seconds the system asks instead. */
  quitAsked: QuitQuestion;
}

export type CallName = keyof BackendCalls;
export type EventName = keyof BackendEvents;
export type CallRequest<K extends CallName> = BackendCalls[K]['request'];
export type CallResponse<K extends CallName> = BackendCalls[K]['response'];

export type ContractErrorCode =
  | 'notImplemented'
  | 'invalidRequest'
  | 'notFound'
  | 'conflict'
  | 'permissionDenied'
  | 'diskFull'
  | 'internal';

export interface ContractErrorInfo {
  code: ContractErrorCode;
  /** Plain-language text that is safe to show the user. */
  message: string;
}

/** Thrown by `Backend.call`. Errors cross IPC as data, so `code` survives the process boundary. */
export class ContractError extends Error {
  readonly code: ContractErrorCode;

  constructor({ code, message }: ContractErrorInfo) {
    super(message);
    this.name = 'ContractError';
    this.code = code;
  }
}

export type Unsubscribe = () => void;

/** The only surface the UI uses. The Electron bridge and the mock both implement it. */
export interface Backend {
  call<K extends CallName>(
    name: K,
    ...args: CallRequest<K> extends void ? [] : [request: CallRequest<K>]
  ): Promise<CallResponse<K>>;
  on<K extends EventName>(name: K, listener: (payload: BackendEvents[K]) => void): Unsubscribe;
}

/** What a call becomes on the wire between the preload script and the main process. */
export type CallEnvelope<T = unknown> =
  { ok: true; value: T } | { ok: false; error: ContractErrorInfo };

/** The object the preload script exposes on `window.scribeBridge`. */
export interface ScribeBridge {
  readonly platform: string;
  invoke(name: CallName, request: unknown): Promise<CallEnvelope>;
  subscribe(name: EventName, listener: (payload: unknown) => void): Unsubscribe;
}

// Written as records so the compiler rejects a call or event that is missing here. The preload
// script and the main process allow exactly these names.
const CALL_TABLE: Record<CallName, true> = {
  startRecording: true,
  pauseRecording: true,
  resumeRecording: true,
  stopRecording: true,
  getRecordingSnapshot: true,
  pickAudioFile: true,
  importAudioFile: true,
  cancelImport: true,
  listImports: true,
  listInputDevices: true,
  listMeetingApps: true,
  selectSources: true,
  startAudioCheck: true,
  stopAudioCheck: true,
  getTranscript: true,
  getUndoState: true,
  applyCorrection: true,
  reassignSpeaker: true,
  undo: true,
  redo: true,
  seekAudio: true,
  pauseAudio: true,
  setPlaybackRate: true,
  getPlaybackMedia: true,
  listProfiles: true,
  getProfileClips: true,
  getProfileUndoState: true,
  undoProfileChange: true,
  redoProfileChange: true,
  listSpeakerSuggestions: true,
  renameSpeaker: true,
  mergeSpeakers: true,
  splitSpeaker: true,
  deleteProfile: true,
  answerSpeakerSuggestion: true,
  listTerms: true,
  updateTerm: true,
  deleteTerm: true,
  listVocabularySuggestions: true,
  answerVocabularySuggestion: true,
  getVocabularyUndoState: true,
  undoVocabulary: true,
  redoVocabulary: true,
  getSummary: true,
  generateSummary: true,
  cancelSummary: true,
  updateSummaryItem: true,
  getNotesPrompt: true,
  setNotesLayout: true,
  saveNotesFile: true,
  pickNotesDocument: true,
  addChatNotes: true,
  getChatNotes: true,
  updateNotesDetails: true,
  removeChatNote: true,
  saveNotesDocument: true,
  deleteChatNotes: true,
  listMeetings: true,
  getMeeting: true,
  retryFinalPass: true,
  updateMeeting: true,
  searchMeetings: true,
  deleteMeeting: true,
  openMeetingFolder: true,
  exportMeeting: true,
  revealExport: true,
  exportAudio: true,
  cancelAudioExport: true,
  revealAudioExport: true,
  getPrivacyJurisdictions: true,
  getSharedLibraryNotice: true,
  dismissSharedLibraryNotice: true,
  getSettings: true,
  updateSettings: true,
  pickStorageLocation: true,
  getPerformanceCheck: true,
  runPerformanceCheck: true,
  cancelPerformanceCheck: true,
  checkModelUpdates: true,
  installModelUpdate: true,
  revertModel: true,
  getLibraryRecovery: true,
  resolveLibraryRecovery: true,
  answerQuit: true,
  getSetupStatus: true,
  startModelDownload: true,
  cancelModelDownload: true,
  requestPermission: true,
  getAppInfo: true,
  getLicenses: true,
  openLogsFolder: true,
  showMiniWindow: true,
};

const EVENT_TABLE: Record<EventName, true> = {
  recordingStateChanged: true,
  pauseSpansChanged: true,
  recordingHealth: true,
  importProgress: true,
  importFinished: true,
  importFailed: true,
  importCancelled: true,
  finalPassProgress: true,
  deviceChanged: true,
  levelMeter: true,
  audioCheck: true,
  transcriptChanged: true,
  transcriptionLag: true,
  playbackPosition: true,
  speakerSuggestion: true,
  summaryProgress: true,
  summaryOutdated: true,
  exportFinished: true,
  audioExportProgress: true,
  meetingChanged: true,
  modelDownloadProgress: true,
  miniWindowHiddenChanged: true,
  quitAsked: true,
};

export const CALL_NAMES = Object.keys(CALL_TABLE) as CallName[];
export const EVENT_NAMES = Object.keys(EVENT_TABLE) as EventName[];

export const IPC_CALL_CHANNEL = 'scrb:call';
export const IPC_EVENT_CHANNEL = 'scrb:event';
