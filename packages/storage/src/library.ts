import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { AtomicWriteOptions } from './atomic.ts';
import { atomicWriteFile, removeTempFiles } from './atomic.ts';
import * as corrections from './corrections.ts';
import type { CorrectionInput, ModelReplacement } from './corrections.ts';
import { backupIndex, openIndex, type DatabaseSync } from './db/database.ts';
import {
  deleteMeetingRows,
  findMeetingRows,
  getMeetingRow,
  indexTraces,
  listMeetingRows,
  upsertMeeting,
  type MeetingRow,
} from './db/meetings-index.ts';
import { normalizeVocabularyTerm, SettingsStore, type AutoDeletePeriod } from './db/settings.ts';
import { VocabularyStore, type VocabularyContextRef } from './db/vocabulary.ts';
import { VoiceProfileStore, type VoiceProfile } from './db/voice-profiles.ts';
import {
  readSuggestionsFile,
  writeSuggestionsFile,
  type StoredSuggestion,
} from './suggestions-file.ts';
import { desiredContributions, touchedSpeakers } from './voice-contributions.ts';
import {
  readStagedVoices,
  readVoicesFile,
  writeStagedVoices,
  writeVoicesFile,
  type VoiceEntry,
  type VoicesFile,
} from './voices-file.ts';
import {
  CorrectionConflictError,
  MeetingNotFoundError,
  StaleRevisionError,
  StorageError,
} from './errors.ts';
import {
  MEETING_FORMAT,
  type MeetingMeta,
  type MeetingSource,
  type MeetingStatus,
} from './formats/meeting.ts';
import { CHAT_NOTES_FORMAT, type ChatNotesFile } from './formats/chat-notes.ts';
import { mergeRegeneratedSummary, SUMMARY_FORMAT, type SummaryFile } from './formats/summary.ts';
import {
  emptyTranscript,
  TRANSCRIPT_FORMAT,
  type Correction,
  type Segment,
  type Speaker,
  type TranscriptFile,
} from './formats/transcript.ts';
import { loadDocument, saveDocument } from './formats/versioned.ts';
import {
  DELETING_PREFIX,
  libraryPaths,
  meetingCachePath,
  meetingFolderName,
  meetingFolderPath,
  meetingPaths,
  type LibraryPaths,
  type MeetingPaths,
} from './layout.ts';
import { errorFields, Logger } from './logs.ts';
import { renameWithRetry } from './rename-retry.ts';
import {
  buildSuggestionGroups,
  SUGGESTION_MEETING_LIMIT,
  SUGGESTION_RECORD_LIMIT,
  type ScannedMeeting,
  type SuggestionGroup,
  type VocabularySuggestions,
} from './vocabulary-suggestions.ts';
import type { DisfluencyOptions } from './disfluency.ts';
import { searchTranscript, type TranscriptHit } from './search.ts';

/** Taken before any meeting lock, everywhere: matching, profile deletion and reconcile. */
const PROFILE_LOCK = 'voice-profile-assignments';
const DAY_MS = 86_400_000;
const SEARCH_CONCURRENCY = 4;
const RM_OPTIONS = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 } as const;
const PERIOD_DAYS: Record<Exclude<AutoDeletePeriod, 'never'>, number> = {
  '15d': 15,
  '30d': 30,
  '60d': 60,
  '90d': 90,
  '180d': 180,
  '1y': 365,
};
/** Meetings still being made are never old enough to delete. */
const RETAINED_STATUSES: readonly MeetingStatus[] = ['ready', 'recovered'];

export interface CreateMeetingInput {
  title: string;
  date?: string;
  source?: MeetingSource;
  status?: MeetingStatus;
  durationMs?: number;
  buildVoiceProfiles?: boolean;
}

export type MeetingChanges = Partial<
  Pick<
    MeetingMeta,
    | 'title'
    | 'date'
    | 'durationMs'
    | 'status'
    | 'buildVoiceProfiles'
    | 'transcriptionFailure'
    | 'statusBeforeReprocess'
    | 'autoTitle'
  >
>;

export interface DeleteReport {
  meetingId: string;
  /** True only when every check found nothing left. */
  ok: boolean;
  /** What is still there: file paths for the UI, or `index:<table>`. Never log these. */
  remaining: string[];
  /** Set when the caller asked for learned data to go: only items this meeting alone supported. */
  learned?: {
    profiles: number;
    terms: number;
    /** Voice profiles that should have gone but could not be removed. */
    profilesFailed: number;
    /** Transcript edits made while unlinking removed profiles, for the caller to announce. */
    transcriptChanges: { before: TranscriptFile; after: TranscriptFile }[];
  };
}

export interface AutoDeleteRun {
  scope: 'audio' | 'meeting';
  /** Skipped while a recording runs; the next run picks the work up. */
  deferred: boolean;
  results: DeleteReport[];
}

export interface ReconcileReport {
  added: string[];
  removed: string[];
  updated: string[];
  /** Interrupted imports removed: the user's original file is untouched. */
  discardedImports: string[];
  /** Deletes a crash cut short and this run finished. */
  finishedDeletes: string[];
  /** Status still `recording`: the capture layer owns recovering these. */
  interruptedRecordings: string[];
  /** Status still `finalPassRunning`: the app quit or crashed during the pass. */
  interruptedFinalPasses: string[];
  /** Folders with no readable meeting.json. Kept and not indexed, as they may hold audio. */
  unreadableFolders: string[];
}

export interface SearchResult {
  meeting: MeetingRow;
  matchedIn: ('title or date' | 'transcript')[];
  hits: TranscriptHit[];
  hitCount: number;
}

export interface SearchOutcome {
  results: SearchResult[];
  /** Meetings whose transcript could not be read, so the results may be incomplete. */
  skippedMeetingIds: string[];
}

export interface SearchOptions {
  origin?: 'recorded' | 'imported';
  fromDate?: string;
  toDate?: string;
  hitsPerMeeting?: number;
  /** Hidden words are not searched (see disfluency.ts). */
  hide?: DisfluencyOptions;
  signal?: AbortSignal;
}

export interface LibraryOptions {
  root: string;
  now?: () => Date;
  logger?: Logger;
}

export interface RootPrivacyAssessment {
  mayBeShared: boolean;
  mappedNetworkDrive: boolean | null;
  redirected: boolean | null;
  windowsAccessVerified: boolean;
}

export interface RootPrivacyProbes {
  platform?: NodeJS.Platform;
  isMappedNetworkDrive?: (root: string) => Promise<boolean | null>;
  realpath?: (root: string) => Promise<string | null>;
  effectiveAccessIsPrivate?: (root: string) => Promise<boolean | null>;
}

async function exists(target: string): Promise<boolean> {
  try {
    await fs.lstat(target);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

async function privateDirectory(target: string): Promise<void> {
  try {
    const info = await fs.lstat(target);
    if (info.isDirectory() && !info.isSymbolicLink()) await fs.chmod(target, 0o700);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

async function detectMappedNetworkDrive(root: string): Promise<boolean | null> {
  const drive = /^([a-z]:)[\\/]/i.exec(path.win32.resolve(root))?.[1]?.toUpperCase();
  if (!drive) return false;
  try {
    const stdout = await new Promise<string>((resolve, reject) => {
      execFile(
        'net.exe',
        ['use'],
        { encoding: 'utf8', timeout: 3_000, windowsHide: true },
        (error, output) => {
          if (error) reject(error);
          else resolve(output);
        },
      );
    });
    return stdout.split(/\r?\n/).some((line) => {
      const fields = line.trim().split(/\s+/);
      return fields.some(
        (field, index) => field.toUpperCase() === drive && fields[index + 1]?.startsWith('\\\\'),
      );
    });
  } catch {
    return null;
  }
}

function windowsPathKey(value: string): string {
  return path.win32
    .normalize(value)
    .replace(/^\\\\\?\\UNC\\/i, '\\\\')
    .replace(/^\\\\\?\\/, '')
    .replace(/[\\/]+$/, '')
    .toLowerCase();
}

/**
 * Evaluate the selected root conservatively. Node does not expose effective Windows ACL checks,
 * so an unverified Windows root is reported as potentially shared. Probe overrides let tests
 * exercise the same production decision with simulated Windows path and permission results.
 */
export async function assessRootPrivacy(
  root: string,
  existed: boolean,
  probes: RootPrivacyProbes = {},
): Promise<RootPrivacyAssessment> {
  const platform = probes.platform ?? process.platform;
  if (platform !== 'win32') {
    if (!existed) {
      return {
        mayBeShared: false,
        mappedNetworkDrive: false,
        redirected: false,
        windowsAccessVerified: true,
      };
    }
    return {
      mayBeShared: ((await fs.stat(root)).mode & 0o077) !== 0,
      mappedNetworkDrive: false,
      redirected: false,
      windowsAccessVerified: true,
    };
  }

  const resolvedRoot = path.win32.resolve(root);
  const publicRoot = path.win32.resolve(process.env['PUBLIC'] ?? 'C:\\Users\\Public');
  const isPublicRoot =
    windowsPathKey(resolvedRoot) === windowsPathKey(publicRoot) ||
    windowsPathKey(resolvedRoot).startsWith(`${windowsPathKey(publicRoot)}\\`);
  const [mappedNetworkDrive, realpath, effectiveAccessIsPrivate] = await Promise.all([
    probes.isMappedNetworkDrive
      ? probes.isMappedNetworkDrive(root)
      : detectMappedNetworkDrive(root),
    probes.realpath ? probes.realpath(root) : fs.realpath(root).catch(() => null),
    // Node core has no effective-access ACL query. Until one is available, fail closed.
    probes.effectiveAccessIsPrivate ? probes.effectiveAccessIsPrivate(root) : Promise.resolve(null),
  ]);
  const redirected =
    realpath === null ? null : windowsPathKey(realpath) !== windowsPathKey(resolvedRoot);
  const isUncPath = windowsPathKey(resolvedRoot).startsWith('\\\\');
  const mayBeShared =
    isUncPath ||
    isPublicRoot ||
    mappedNetworkDrive !== false ||
    redirected !== false ||
    effectiveAccessIsPrivate !== true;

  return {
    mayBeShared,
    mappedNetworkDrive,
    redirected,
    windowsAccessVerified: effectiveAccessIsPrivate !== null,
  };
}

async function looksShared(root: string, existed: boolean): Promise<boolean> {
  return (await assessRootPrivacy(root, existed)).mayBeShared;
}

async function hasAnyFile(dir: string): Promise<boolean> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) return true;
    if (await hasAnyFile(path.join(dir, entry.name))) return true;
  }
  return false;
}

function isAlive(correction: Correction | undefined): boolean {
  return correction !== undefined && correction.state === 'active';
}

/**
 * One library folder. The meeting folder is the true copy: every change lands there first and
 * the index follows, so a crash between the two is repaired by `reconcile` on the next open.
 * All writes to one meeting run one at a time, so a slow final pass cannot overwrite an edit.
 */
/** What a hand rename does to voice profiles. Chosen by the caller; see `profile-learning.ts`. */
export type RenameLearning = (context: {
  name: string;
  speaker: Speaker;
  voice: VoiceEntry | null;
  voicesModelId: string | null;
  /** Merged, split or overridden: this voice no longer stands for one person. */
  touched: boolean;
  linked: VoiceProfile | null;
  profiles: VoiceProfile[];
}) => { unlink: boolean; target: { profileId: string } | { create: string } | null };

/** Incoming final segments keep their IDs through correction replay, even when speakers are rekeyed. */
export function finalPassSpeakerIds(
  incoming: ModelReplacement,
  saved: TranscriptFile,
): Map<string, string> {
  const source = new Map(incoming.segments.map((segment) => [segment.id, segment.speakerId]));
  const candidates = new Map<string, Set<string>>();
  for (const segment of saved.segments) {
    const id = source.get(segment.id);
    if (id === undefined) continue;
    const ids = candidates.get(id) ?? new Set<string>();
    ids.add(segment.speakerId);
    candidates.set(id, ids);
  }
  const result = new Map<string, string>();
  for (const [id, ids] of candidates) {
    const target = [...ids][0];
    if (
      ids.size === 1 &&
      target !== undefined &&
      [...candidates.values()].filter((other) => other.has(target)).length === 1 &&
      saved.speakers.some((speaker) => speaker.id === target)
    ) {
      result.set(id, target);
    }
  }
  return result;
}

export class Library {
  readonly paths: LibraryPaths;
  /** True when the user-selected root appears readable by other local users. */
  readonly rootMayBeShared: boolean;
  readonly settings: SettingsStore;
  readonly vocabulary: VocabularyStore;
  readonly voiceProfiles: VoiceProfileStore;
  readonly retainedIndexSnapshot: boolean;
  readonly logger: Logger;
  /** Where a corrupt index was moved. Vocabulary and voice profiles must be rebuilt if set. */
  readonly replacedCorruptIndex: string | null;
  /** What the repair on open found. */
  readonly openReport: ReconcileReport;

  private readonly db: DatabaseSync;
  private readonly clock: () => Date;
  private readonly locks = new Map<string, Promise<unknown>>();
  private scheduledDeletion: Promise<void> = Promise.resolve();
  private autoDeletionInFlight: Promise<AutoDeleteRun> | null = null;
  private meetingChangedListener: ((meeting: MeetingMeta) => void) | null = null;

  private constructor(
    paths: LibraryPaths,
    db: DatabaseSync,
    logger: Logger,
    clock: () => Date,
    replacedCorruptIndex: string | null,
    retainedIndexSnapshot: boolean,
    rootMayBeShared: boolean,
  ) {
    this.paths = paths;
    this.db = db;
    this.logger = logger;
    this.clock = clock;
    this.replacedCorruptIndex = replacedCorruptIndex;
    this.retainedIndexSnapshot = retainedIndexSnapshot;
    this.rootMayBeShared = rootMayBeShared;
    const now = (): string => clock().toISOString();
    this.settings = new SettingsStore(db);
    this.vocabulary = new VocabularyStore(db, now);
    this.voiceProfiles = new VoiceProfileStore(db, now);
    this.openReport = {
      added: [],
      removed: [],
      updated: [],
      discardedImports: [],
      finishedDeletes: [],
      interruptedRecordings: [],
      interruptedFinalPasses: [],
      unreadableFolders: [],
    };
  }

  static async open(options: LibraryOptions): Promise<Library> {
    const paths = libraryPaths(options.root);
    const rootExisted = await exists(paths.root);
    await fs.mkdir(paths.root, {
      recursive: true,
      mode: process.platform === 'win32' ? undefined : 0o700,
    });
    await Promise.all(
      [paths.meetings, paths.models, paths.logs, paths.cache].map((dir) =>
        fs.mkdir(dir, { recursive: true, mode: process.platform === 'win32' ? undefined : 0o700 }),
      ),
    );
    const rootMayBeShared = await looksShared(paths.root, rootExisted);
    if (process.platform !== 'win32') {
      await Promise.all(
        [paths.meetings, paths.models, paths.logs, paths.cache].map(privateDirectory),
      );
    }
    const clock = options.now ?? (() => new Date());
    const logger = options.logger ?? new Logger(paths.logs, clock);
    const { db, replacedCorruptIndex, retainedSnapshot } = await openIndex(paths.index);
    const library = new Library(
      paths,
      db,
      logger,
      clock,
      replacedCorruptIndex,
      retainedSnapshot,
      rootMayBeShared,
    );
    Object.assign(library.openReport, await library.reconcile());
    // Resolve staged voice evidence before callers can inspect profiles or meetings. Recovery
    // never runs an embedding model; it only restores or discards interrupted file/row updates.
    for (const row of library.listMeetings()) {
      await library.recoverInterruptedVoices(row.id);
    }
    if (process.platform !== 'win32') await library.secureMeetingDirectories();
    await library.repairVocabulary();
    await logger.prune();
    logger.log('info', 'library-opened', { corruptIndexReplaced: replacedCorruptIndex !== null });
    return library;
  }

  private async secureMeetingDirectories(): Promise<void> {
    for (const row of this.listMeetings()) {
      const files = this.meetingPaths(row.id);
      await Promise.all(
        [files.folder, files.audio, files.audioMicrophone, files.audioMeeting, files.exports].map(
          privateDirectory,
        ),
      );
    }
  }

  setMeetingChangedListener(listener: ((meeting: MeetingMeta) => void) | null): void {
    this.meetingChangedListener = listener;
  }

  async close(): Promise<void> {
    await this.scheduledDeletion;
    await this.autoDeletionInFlight;
    await Promise.allSettled(this.locks.values());
    this.db.close();
    await this.logger.flush();
  }

  /** Copies a consistent index snapshot using SQLite's online backup API. */
  async backupIndexTo(destination: string): Promise<void> {
    await backupIndex(this.db, destination);
    if (process.platform !== 'win32') await fs.chmod(destination, 0o600);
  }

  /** True while scheduled or manual auto-delete owns a library write. */
  isAutoDeleteBusy(): boolean {
    return this.autoDeletionInFlight !== null;
  }

  private nowIso(): string {
    return this.clock().toISOString();
  }

  private withLock<T>(meetingId: string, work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const previous = this.locks.get(meetingId) ?? Promise.resolve();
    let waiting = true;
    const start = () => {
      waiting = false;
      signal?.throwIfAborted();
      return work();
    };
    const run = previous.then(start, start);
    const settled = run.catch(() => undefined);
    this.locks.set(meetingId, settled);
    void settled.then(() => {
      if (this.locks.get(meetingId) === settled) this.locks.delete(meetingId);
    });
    if (!signal) return run;
    // Cancel only the caller's queued wait; the lock chain still owns any started persistence.
    return new Promise<T>((resolve, reject) => {
      const abort = () => {
        if (waiting) reject(signal.reason);
      };
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
      void run.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
    });
  }

  private requireRow(meetingId: string): MeetingRow {
    const row = getMeetingRow(this.db, meetingId);
    if (row === null) throw new MeetingNotFoundError(meetingId);
    return row;
  }

  /** Paths inside a meeting, for the capture, export and open-folder code. */
  /** Scratch space outside the meeting folder, removed with the meeting. */
  meetingCache(meetingId: string): string {
    this.requireRow(meetingId);
    return meetingCachePath(this.paths, meetingId);
  }

  meetingPaths(meetingId: string): MeetingPaths {
    const row = this.requireRow(meetingId);
    return meetingPaths(meetingFolderPath(this.paths, row.folder));
  }

  async createMeeting(input: CreateMeetingInput): Promise<MeetingMeta> {
    const createdAt = this.nowIso();
    const meta: MeetingMeta = {
      schemaVersion: 1,
      id: randomUUID(),
      title: input.title,
      date: input.date ?? createdAt,
      createdAt,
      durationMs: input.durationMs ?? 0,
      source: input.source ?? 'recorded',
      status: input.status ?? 'ready',
      audioDeletedAt: null,
      buildVoiceProfiles: input.buildVoiceProfiles ?? false,
    };
    const folder = await this.makeMeetingFolder(meetingFolderName(meta.date, meta.title));
    const files = meetingPaths(meetingFolderPath(this.paths, folder));
    await Promise.all(
      [files.audioMicrophone, files.audioMeeting, files.exports].map((dir) =>
        fs.mkdir(dir, { recursive: true, mode: process.platform === 'win32' ? undefined : 0o700 }),
      ),
    );
    await saveDocument(files.meta, meta, null);
    upsertMeeting(this.db, meta, folder);
    this.logger.log('info', 'meeting-created', { meetingId: meta.id, source: meta.source });
    this.meetingChangedListener?.(meta);
    return meta;
  }

  private async makeMeetingFolder(base: string): Promise<string> {
    for (let attempt = 1; ; attempt += 1) {
      const name = attempt === 1 ? base : `${base} (${attempt})`;
      try {
        await fs.mkdir(meetingFolderPath(this.paths, name), {
          mode: process.platform === 'win32' ? undefined : 0o700,
        });
        return name;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
    }
  }

  async getMeeting(meetingId: string): Promise<MeetingMeta> {
    const loaded = await loadDocument(MEETING_FORMAT, this.meetingPaths(meetingId).meta);
    if (loaded === null) throw new MeetingNotFoundError(meetingId);
    return loaded.doc;
  }

  listMeetings(): MeetingRow[] {
    return listMeetingRows(this.db);
  }

  /** The folder keeps its first name; titles change here, so open handles stay valid. */
  updateMeeting(meetingId: string, changes: MeetingChanges): Promise<MeetingMeta> {
    return this.withLock(meetingId, () => this.writeMeta(meetingId, changes));
  }

  /**
   * Changes the meeting only if `allow` accepts its current file, with the check and the write in
   * one hold of the meeting lock, so a rename cannot land between them. Null when refused.
   */
  updateMeetingIf(
    meetingId: string,
    allow: (current: MeetingMeta) => boolean,
    changes: MeetingChanges,
  ): Promise<MeetingMeta | null> {
    return this.withLock(meetingId, async () => {
      const loaded = await loadDocument(MEETING_FORMAT, this.meetingPaths(meetingId).meta);
      if (loaded === null) throw new MeetingNotFoundError(meetingId);
      return allow(loaded.doc) ? this.writeMeta(meetingId, changes) : null;
    });
  }

  private async writeMeta(meetingId: string, changes: Partial<MeetingMeta>): Promise<MeetingMeta> {
    const row = this.requireRow(meetingId);
    const file = this.meetingPaths(meetingId).meta;
    const loaded = await loadDocument(MEETING_FORMAT, file);
    if (loaded === null) throw new MeetingNotFoundError(meetingId);
    const next = { ...loaded.doc, ...changes };
    await saveDocument(file, next, loaded.fileVersion);
    upsertMeeting(this.db, next, row.folder);
    this.meetingChangedListener?.(next);
    return next;
  }

  async readTranscript(meetingId: string): Promise<TranscriptFile> {
    const loaded = await loadDocument(TRANSCRIPT_FORMAT, this.meetingPaths(meetingId).transcript);
    return loaded?.doc ?? emptyTranscript(meetingId);
  }

  private async changeTranscript(
    meetingId: string,
    change: (current: TranscriptFile) => TranscriptFile | Promise<TranscriptFile>,
    options: {
      userEdit: boolean;
      /** The change is a re-run final pass: the summary banner says so. */
      reprocessed?: boolean;
      expectedRevision?: number;
      write?: AtomicWriteOptions;
      beforeSave?: () => void;
      finalVoices?: { incoming: ModelReplacement; voices: VoicesFile | null };
    },
  ): Promise<TranscriptFile> {
    return this.withLock(meetingId, async () => {
      const file = this.meetingPaths(meetingId).transcript;
      const loaded = await loadDocument(TRANSCRIPT_FORMAT, file);
      const current = loaded?.doc ?? emptyTranscript(meetingId);
      const { expectedRevision } = options;
      if (expectedRevision !== undefined && expectedRevision !== current.revision) {
        throw new StaleRevisionError(expectedRevision, current.revision);
      }
      const changed = await change(current);
      if (changed === current) return current;
      // Flag first: after a crash a false "may be outdated" is harmless; a missing one is not.
      if (options.userEdit) await this.flagSummaryOutdated(meetingId, options.reprocessed === true);
      const next = { ...changed, revision: current.revision + 1 };
      const learningChanged = current.corrections !== next.corrections;
      if (learningChanged) this.settings.set(`vocabulary.pending.${meetingId}`, true);
      options.beforeSave?.();
      let stash: (() => Promise<void>) | undefined;
      if (options.finalVoices) {
        // Positional speaker IDs are not evidence of identity across final passes. The old
        // evidence moves to a revision-stamped stash first, so a save that provably did not
        // happen can put it back, and a crash is settled by `recoverInterruptedVoices`.
        const files = this.meetingPaths(meetingId);
        await fs.rm(files.suggestions, { force: true });
        const old = await readVoicesFile(files.voices).catch(() => null);
        if (old) {
          await writeStagedVoices(`${files.voices}.invalidated`, old, {
            invalidatedRevision: current.revision,
          });
          stash = async () => {
            await fs.rename(`${files.voices}.invalidated`, files.voices);
          };
        }
        await fs.rm(files.voices, { force: true });
      }
      try {
        await saveDocument(file, next, loaded?.fileVersion ?? null, options.write);
      } catch (error) {
        if (options.finalVoices) {
          // Restore only when the old transcript is proven still in place; otherwise fail closed.
          const after = await loadDocument(TRANSCRIPT_FORMAT, file).catch(() => null);
          if (after?.doc.revision === current.revision && stash) {
            const restored = await stash().then(
              () => readVoicesFile(this.meetingPaths(meetingId).voices).catch(() => null),
              () => null,
            );
            if (restored) this.reconcileVoiceRows(meetingId, current, restored);
          } else {
            // The replacement transcript may already be authoritative. Remove any old
            // contribution rows before returning the ambiguous write failure.
            const authoritative = after?.doc ?? next;
            this.settleRows(meetingId, authoritative, null);
            await fs.rm(`${this.meetingPaths(meetingId).voices}.invalidated`, { force: true });
          }
        }
        throw error;
      }
      let freshEvidenceSaved = false;
      if (options.finalVoices?.voices) {
        try {
          const meeting = await this.getMeeting(meetingId);
          if (meeting.buildVoiceProfiles && meeting.audioDeletedAt === null) {
            const { incoming, voices } = options.finalVoices;
            const ids = finalPassSpeakerIds(incoming, next);
            const freshVoices = {
              modelId: voices.modelId,
              speakers: voices.speakers.flatMap((voice) => {
                const speakerId = ids.get(voice.speakerId);
                return speakerId === undefined ? [] : [{ ...voice, speakerId }];
              }),
            };
            await writeVoicesFile(this.meetingPaths(meetingId).voices, freshVoices);
            this.reconcileVoiceRows(meetingId, next, freshVoices);
            freshEvidenceSaved = true;
          }
        } catch (error) {
          this.logger.log('warn', 'voices-not-saved', errorFields(error));
        }
      }
      if (options.finalVoices) {
        // The invalidation marker stays until the new evidence is reconciled, or old
        // contribution embeddings are cleared. A restart can repeat either settlement.
        if (!freshEvidenceSaved) this.settleRows(meetingId, next, null);
        await fs.rm(`${this.meetingPaths(meetingId).voices}.invalidated`, { force: true });
      }
      if (learningChanged) {
        try {
          this.syncVocabulary(meetingId, current, next);
          this.settings.delete(`vocabulary.pending.${meetingId}`);
        } catch (error) {
          // User corrections are saved before vocabulary; repair later, never roll back the edit.
          this.logger.log('warn', 'vocabulary-learning-pending', {
            meetingId,
            ...errorFields(error),
          });
        }
      }
      return next;
    });
  }

  /** Whole-file save. Pass the revision you read, or a newer file is refused, not overwritten. */
  saveTranscript(
    meetingId: string,
    transcript: TranscriptFile,
    expectedRevision: number,
    write: AtomicWriteOptions = {},
  ): Promise<TranscriptFile> {
    return this.changeTranscript(meetingId, () => transcript, {
      userEdit: false,
      expectedRevision,
      write,
    });
  }

  appendSegments(
    meetingId: string,
    segments: Segment[],
    speakers: Speaker[] = [],
    expectedRevision?: number,
  ): Promise<TranscriptFile> {
    return this.changeTranscript(
      meetingId,
      (current) => corrections.appendSegments(current, segments, speakers),
      { userEdit: false, ...(expectedRevision === undefined ? {} : { expectedRevision }) },
    );
  }

  mergeLiveSpeaker(
    meetingId: string,
    request: corrections.LiveSpeakerMerge,
    expectedRevision: number,
    write: AtomicWriteOptions = {},
  ): Promise<TranscriptFile> {
    return this.changeTranscript(
      meetingId,
      (current) => corrections.mergeLiveSpeaker(current, request),
      { userEdit: false, expectedRevision, write },
    );
  }

  replaceLiveSegments(
    meetingId: string,
    segmentIds: string[],
    incoming: ModelReplacement,
    expectedRevision?: number,
  ): Promise<TranscriptFile> {
    return this.changeTranscript(
      meetingId,
      (current) => corrections.replaceLiveSegments(current, segmentIds, incoming),
      { userEdit: false, ...(expectedRevision === undefined ? {} : { expectedRevision }) },
    );
  }

  /** Reads the latest file under the lock, so corrections made during the pass are kept too. */
  applyFinalPass(
    meetingId: string,
    incoming: ModelReplacement,
    voices: VoicesFile | null = null,
  ): Promise<TranscriptFile> {
    return this.transcriptEdit(meetingId, () =>
      this.changeTranscript(meetingId, (current) => corrections.applyFinalPass(current, incoming), {
        userEdit: true,
        reprocessed: true,
        finalVoices: { incoming, voices },
      }),
    );
  }

  async applyCorrection(meetingId: string, input: CorrectionInput): Promise<TranscriptFile> {
    return this.changeTranscript(
      meetingId,
      (current) => corrections.applyCorrection(current, input).transcript,
      { userEdit: true },
    );
  }

  revertCorrection(meetingId: string, correctionId: string): Promise<TranscriptFile> {
    return this.edit(meetingId, (t) =>
      corrections.revertCorrection(t, correctionId, this.nowIso()),
    );
  }

  /** Unlink a deleted voice profile from saved speaker layers and undo history first. */
  async deleteVoiceProfile(
    profileId: string,
  ): Promise<{ before: TranscriptFile; after: TranscriptFile }[]> {
    return this.withLock(PROFILE_LOCK, () => this.unlinkVoiceProfile(profileId));
  }

  /** Share the assignment lock through scan, unlink and removal so no new link escapes the scan. */
  private async unlinkVoiceProfile(
    profileId: string,
  ): Promise<{ before: TranscriptFile; after: TranscriptFile }[]> {
    const affected: { meetingId: string; before: TranscriptFile }[] = [];
    const linkedMeetings = new Set(this.voiceProfiles.get(profileId)?.meetingIds ?? []);
    for (const row of this.listMeetings()) {
      const busy =
        row.status === 'recording' ||
        row.status === 'importing' ||
        row.status === 'finalPassRunning';
      if (busy && linkedMeetings.has(row.id)) {
        throw new StorageError(
          'PROFILE_BUSY',
          'Wait for the meeting to finish before deleting the profile.',
        );
      }
      let before: TranscriptFile;
      try {
        before = await this.readTranscript(row.id);
      } catch (error) {
        // An unreadable active meeting might hold an unindexed link; do not delete it blindly.
        if (busy) {
          throw new StorageError(
            'PROFILE_BUSY',
            'Wait for the meeting to finish before deleting the profile.',
          );
        }
        this.logger.log('warn', 'profile-unlink-transcript-unreadable', {
          meetingId: row.id,
          ...errorFields(error),
        });
        continue;
      }
      const inSpeakers = before.speakers.some((speaker) => speaker.profileId === profileId);
      const inHistory = [...before.undoStack, ...before.redoStack].some((entry) =>
        entry.speakers.some(
          (patch) => patch.before?.profileId === profileId || patch.after?.profileId === profileId,
        ),
      );
      if (!inSpeakers && !inHistory) continue;
      if (busy) {
        throw new StorageError(
          'PROFILE_BUSY',
          'Wait for the meeting to finish before deleting the profile.',
        );
      }
      affected.push({ meetingId: row.id, before });
    }

    const unlink = (speaker: Speaker | null): Speaker | null =>
      speaker?.profileId === profileId ? { ...speaker, profileId: null } : speaker;

    const changed: { before: TranscriptFile; after: TranscriptFile }[] = [];
    for (const { meetingId, before } of affected) {
      const relink = (current: TranscriptFile): TranscriptFile => ({
        ...current,
        speakers: current.speakers.map((speaker) => unlink(speaker) as Speaker),
        undoStack: current.undoStack.map((entry) => ({
          ...entry,
          speakers: entry.speakers.map((patch) => ({
            ...patch,
            before: unlink(patch.before),
            after: unlink(patch.after),
          })),
        })),
        redoStack: current.redoStack.map((entry) => ({
          ...entry,
          speakers: entry.speakers.map((patch) => ({
            ...patch,
            before: unlink(patch.before),
            after: unlink(patch.after),
          })),
        })),
      });
      // The summary is built from words and names, so this edit does not outdate it.
      const after = await this.changeTranscript(meetingId, relink, { userEdit: false });
      changed.push({ before, after });
    }
    this.voiceProfiles.delete(profileId);
    // Once, here: this code holds the profile lock, so it cannot go through `transcriptEdit`.
    for (const { meetingId } of affected) await this.reconcileQuietly(meetingId);
    return changed;
  }

  assignSpeakerProfiles(
    meetingId: string,
    assignments: { speaker: Speaker; profile: VoiceProfile }[],
    expectedRevision: number,
    signal: AbortSignal,
  ): Promise<TranscriptFile> {
    const snapshot = (profile: VoiceProfile) =>
      JSON.stringify({
        ...profile,
        meetingIds: [...profile.meetingIds].sort(),
      });
    return this.withLock(
      PROFILE_LOCK,
      async () => {
        const saved = await this.changeTranscript(
          meetingId,
          async (current) => {
            if ((await this.getMeeting(meetingId)).status !== 'ready') {
              throw new CorrectionConflictError('Meeting is not complete');
            }
            for (const { speaker } of assignments) {
              const latest = current.speakers.find((s) => s.id === speaker.id);
              if (
                !latest ||
                latest.userNamed ||
                latest.mergedInto !== null ||
                JSON.stringify(latest) !== JSON.stringify(speaker)
              ) {
                throw new CorrectionConflictError('Speaker changed');
              }
            }
            if (assignments.length === 0) return current;
            return corrections.assignSpeakerProfiles(
              current,
              assignments.map(({ speaker, profile }) => {
                if (profile.name === null) throw new CorrectionConflictError('Profile is unnamed');
                return { speakerId: speaker.id, profileId: profile.id, name: profile.name };
              }),
            );
          },
          {
            userEdit: true,
            expectedRevision,
            beforeSave: () => {
              signal.throwIfAborted();
              for (const { profile } of assignments) {
                const latest = this.voiceProfiles.get(profile.id);
                if (
                  !latest ||
                  profile.name === null ||
                  profile.meetingIds.includes(meetingId) ||
                  snapshot(latest) !== snapshot(profile)
                ) {
                  throw new CorrectionConflictError('Profile changed');
                }
              }
            },
          },
        );
        await this.reconcileQuietly(meetingId);
        return saved;
      },
      signal,
    );
  }

  /**
   * With `learning`, the rename may also unlink, grow or create a voice profile. All of it is one
   * call under the profile lock: the transcript edit (which sets or clears `profileId` in the
   * same undo step), then a new profile if one is needed, then reconcile adds the contribution.
   */
  renameSpeaker(
    meetingId: string,
    speakerId: string,
    name: string,
    learning?: RenameLearning,
  ): Promise<TranscriptFile> {
    if (learning === undefined) {
      return this.edit(meetingId, (t) => corrections.renameSpeaker(t, speakerId, name));
    }
    return this.transcriptEdit(meetingId, async () => {
      const made: {
        value: { id: string; name: string; voice: VoiceEntry; modelId: string } | null;
      } = { value: null };
      const oldLink: { from: string | null; to: string | null | undefined } = {
        from: null,
        to: undefined,
      };
      const saved = await this.changeTranscript(
        meetingId,
        async (current) => {
          made.value = null;
          oldLink.from = null;
          oldLink.to = undefined;
          const speaker = current.speakers.find((s) => s.id === speakerId);
          if (speaker === undefined) return corrections.renameSpeaker(current, speakerId, name);
          let voices: VoicesFile | null = null;
          try {
            voices = await readVoicesFile(this.meetingPaths(meetingId).voices);
          } catch (error) {
            this.logger.log('warn', 'voices-unreadable', { meetingId, ...errorFields(error) });
          }
          const voice = voices?.speakers.find((v) => v.speakerId === speakerId) ?? null;
          const decision = learning({
            name,
            speaker,
            voice,
            voicesModelId: voices?.modelId ?? null,
            touched: touchedSpeakers(current).has(speakerId),
            linked: speaker.profileId === null ? null : this.voiceProfiles.get(speaker.profileId),
            profiles: this.voiceProfiles.list(),
          });
          let profileId: string | null | undefined;
          if (decision.target !== null && 'profileId' in decision.target) {
            profileId = decision.target.profileId;
          } else if (decision.target !== null && voice !== null && voices !== null) {
            profileId = randomUUID();
            made.value = {
              id: profileId,
              name: decision.target.create,
              voice,
              modelId: voices.modelId,
            };
          } else if (decision.unlink) {
            profileId = null;
          }
          oldLink.from = speaker.profileId;
          oldLink.to = profileId;
          return corrections.renameSpeaker(current, speakerId, name, profileId);
        },
        { userEdit: true },
      );
      // The speaker no longer points at the old profile: its plain link must not keep the
      // meeting listed. Reconcile re-adds it if an undo points the speaker back.
      if (oldLink.from !== null && oldLink.to !== undefined && oldLink.to !== oldLink.from) {
        this.voiceProfiles.removePlainLink(oldLink.from, meetingId);
      }
      if (made.value !== null) {
        const { id, name: profileName, voice, modelId } = made.value;
        try {
          this.voiceProfiles.create({
            id,
            name: profileName,
            modelId,
            embedding: voice.embedding,
            sampleCount: voice.segments,
            meetingId,
          });
        } catch (error) {
          // The transcript points at a profile that was not made; the next reconcile ignores it.
          this.logger.log('warn', 'voice-profile-not-created', {
            meetingId,
            ...errorFields(error),
          });
        }
      }
      return saved;
    });
  }

  mergeSpeakers(meetingId: string, fromId: string, intoId: string): Promise<TranscriptFile> {
    return this.edit(meetingId, (t) => corrections.mergeSpeakers(t, fromId, intoId));
  }

  splitSpeaker(
    meetingId: string,
    wordIds: string[],
    newLabel: string,
    expectedRevision: number,
  ): Promise<TranscriptFile> {
    return this.transcriptEdit(meetingId, () =>
      this.changeTranscript(
        meetingId,
        async (current) => {
          if ((await this.getMeeting(meetingId)).status !== 'ready') {
            throw new CorrectionConflictError(
              'Wait for the final transcript before splitting a speaker.',
            );
          }
          return corrections.splitSpeaker(current, wordIds, newLabel);
        },
        { userEdit: true, expectedRevision },
      ),
    );
  }

  reassignSpeaker(
    meetingId: string,
    wordIds: string[],
    speakerId: string,
  ): Promise<TranscriptFile> {
    return this.edit(meetingId, (t) => corrections.reassignSpeaker(t, wordIds, speakerId));
  }

  undo(meetingId: string): Promise<TranscriptFile> {
    return this.undoRedo(meetingId, 'undoStack', corrections.undo);
  }

  redo(meetingId: string): Promise<TranscriptFile> {
    return this.undoRedo(meetingId, 'redoStack', corrections.redo);
  }

  /** Undoing or redoing a rename may point a speaker back at a profile whose link went. */
  private undoRedo(
    meetingId: string,
    stack: 'undoStack' | 'redoStack',
    change: (current: TranscriptFile) => TranscriptFile,
  ): Promise<TranscriptFile> {
    const relink = { value: false };
    return this.transcriptEdit(
      meetingId,
      () =>
        this.changeTranscript(
          meetingId,
          (current) => {
            relink.value = current[stack].at(-1)?.label === 'Rename speaker';
            return change(current);
          },
          { userEdit: true },
        ),
      relink,
    );
  }

  private edit(
    meetingId: string,
    change: (current: TranscriptFile) => TranscriptFile,
  ): Promise<TranscriptFile> {
    return this.transcriptEdit(meetingId, () =>
      this.changeTranscript(meetingId, change, { userEdit: true }),
    );
  }

  /**
   * Every entry point that edits a transcript's speakers goes through here: profile lock first,
   * then the edit (which takes the meeting lock), then reconcile, still under the profile lock.
   * Reconcile never runs inside `changeTranscript`, which holds the meeting lock.
   */
  private transcriptEdit<T>(
    meetingId: string,
    run: () => Promise<T>,
    relink: { value: boolean } = { value: false },
  ): Promise<T> {
    return this.withLock(PROFILE_LOCK, async () => {
      const result = await run();
      await this.reconcileQuietly(meetingId, relink.value);
      return result;
    });
  }

  /** The edit is already saved; a failed repair is retried by the next commit, never surfaced. */
  private async reconcileQuietly(meetingId: string, relink = false): Promise<void> {
    try {
      await this.reconcileLocked(meetingId, relink);
    } catch (error) {
      this.logger.log('warn', 'voice-reconcile-failed', { meetingId, ...errorFields(error) });
    }
  }

  /** For callers outside the library that already changed a meeting's speakers. */
  reconcileContributions(meetingId: string): Promise<void> {
    return this.withLock(PROFILE_LOCK, () => this.reconcileLocked(meetingId));
  }

  /**
   * Makes this meeting's contribution rows match its transcript and `voices.json`. The caller
   * holds the profile lock and not the meeting lock. Adds or replaces rows for hand-named,
   * untouched speakers; removes rows nobody qualifies for. Never unlinks and never touches a
   * plain link.
   */
  private reconcileLocked(meetingId: string, relink = false): Promise<void> {
    return this.withLock(meetingId, async () => {
      if (getMeetingRow(this.db, meetingId) === null) return;
      await this.recoverVoicesLocked(meetingId);
      let voices: VoicesFile | null;
      try {
        voices = await readVoicesFile(this.meetingPaths(meetingId).voices);
      } catch (error) {
        // Unreadable is not the same as absent: change nothing.
        this.logger.log('warn', 'voices-unreadable', { meetingId, ...errorFields(error) });
        return;
      }
      const transcript = await this.readTranscript(meetingId);
      this.reconcileVoiceRows(meetingId, transcript, voices, relink);
    });
  }

  private reconcileVoiceRows(
    meetingId: string,
    transcript: TranscriptFile,
    voices: VoicesFile | null,
    relink = false,
  ): void {
    const store = this.voiceProfiles;
    const existing = store.meetingContributions(meetingId);
    store.withContributionTransaction(() => {
      // After undo or redo, a speaker that points at a profile gets its link back (a rename-away
      // removed it). Other edits never add links.
      for (const speaker of relink ? transcript.speakers : []) {
        if (speaker.profileId !== null && store.get(speaker.profileId) !== null) {
          store.ensureLink(speaker.profileId, meetingId);
        }
      }
      if (voices === null && existing.length === 0) return;
      const desired = desiredContributions(transcript, voices, (id) => store.get(id) !== null);
      // A profile merge leaves transcripts pointing at the removed profile; do not delete then.
      if (!desired.dangling) {
        for (const row of existing) {
          if (!desired.qualifying.has(row.profileId)) {
            store.removeContribution(row.profileId, meetingId);
          }
        }
      }
      for (const [profileId, want] of desired.wanted) {
        const profile = store.get(profileId);
        if (profile === null || profile.modelId !== want.modelId) continue;
        if (profile.embedding.length !== want.embedding.length) continue;
        const current = store.contribution(profileId, meetingId);
        const same =
          current !== null &&
          current.sampleCount === want.sampleCount &&
          current.modelId === want.modelId &&
          current.embedding.length === want.embedding.length &&
          current.embedding.every((value, i) => value === want.embedding[i]);
        if (!same) store.setContribution({ profileId, meetingId, ...want });
      }
    });
  }

  /** Rows follow the stored evidence; with none, this meeting contributes nothing. */
  private settleRows(meetingId: string, transcript: TranscriptFile, voices: VoicesFile | null) {
    if (voices?.speakers.length) {
      this.reconcileVoiceRows(meetingId, transcript, voices);
      return;
    }
    const affected = this.voiceProfiles.dropMeetingContributions(meetingId);
    this.voiceProfiles.recomputeProfiles(affected);
  }

  /**
   * Settles an interrupted voice-evidence update. Staged files are never read as evidence, so a
   * stop leaves the committed file as it was: an uncommitted rebuild is discarded and its opt-in
   * undone; evidence set aside for a transcript replacement returns only when the transcript
   * still has the revision it matched. The caller holds the profile and meeting locks.
   */
  private async recoverVoicesLocked(meetingId: string): Promise<void> {
    if (getMeetingRow(this.db, meetingId) === null) return;
    const voices = this.meetingPaths(meetingId).voices;
    const pending = `${voices}.pending`;
    const invalidated = `${voices}.invalidated`;
    let pendingTouched = false;
    let invalidatedTouched = false;
    let restoreInvalidated = false;
    const meeting = await this.getMeeting(meetingId);
    const staged = await readStagedVoices(pending);
    if (staged || (await fs.stat(pending).catch(() => null))) {
      if (staged?.note.wasEnabled !== undefined) {
        await this.writeMeta(meetingId, { buildVoiceProfiles: staged.note.wasEnabled });
      }
      pendingTouched = true;
    }
    const old = await readStagedVoices(invalidated);
    if (old || (await fs.stat(invalidated).catch(() => null))) {
      const transcript = await this.readTranscript(meetingId);
      const present = await fs.stat(voices).catch(() => null);
      restoreInvalidated =
        meeting.audioDeletedAt === null &&
        old !== null &&
        !present &&
        old.note.invalidatedRevision === transcript.revision;
      invalidatedTouched = true;
    }
    if (pendingTouched || invalidatedTouched) {
      const transcript = await this.readTranscript(meetingId);
      let current: VoicesFile | null;
      try {
        current = restoreInvalidated ? (old?.voices ?? null) : await readVoicesFile(voices);
      } catch {
        return;
      }
      this.settleRows(meetingId, transcript, current);
      // Keep each marker until metadata and contribution repair have both completed. Repeating
      // the settlement after another stop is idempotent.
      if (pendingTouched) await fs.rm(pending, { force: true });
      if (invalidatedTouched) {
        if (restoreInvalidated) await fs.rename(invalidated, voices);
        else await fs.rm(invalidated, { force: true });
      }
    }
  }

  recoverInterruptedVoices(meetingId: string): Promise<void> {
    return this.withLock(PROFILE_LOCK, () =>
      this.withLock(meetingId, () => this.recoverVoicesLocked(meetingId)),
    );
  }

  /**
   * Commit a rebuild only while its source, consent and revision still match. `baseSpeakerIds`
   * are the speakers already stored, which the new file keeps. Order: stage the new file,
   * update contribution rows, set opt-in, then rename the staged file into place; the rename is
   * the commit. A stop before it leaves the old file, and recovery removes the leftovers.
   */
  commitRebuiltVoices(
    meetingId: string,
    revision: number,
    wasEnabled: boolean,
    voices: VoicesFile,
    stillAllowed: () => Promise<boolean>,
    signal: AbortSignal,
    baseSpeakerIds: string[] = [],
  ): Promise<boolean> {
    return this.withLock(
      PROFILE_LOCK,
      () =>
        this.withLock(
          meetingId,
          async () => {
            if (getMeetingRow(this.db, meetingId) === null) return false;
            await this.recoverVoicesLocked(meetingId);
            const meeting = await this.getMeeting(meetingId);
            const transcript = await this.readTranscript(meetingId);
            if (
              meeting.status !== 'ready' ||
              meeting.audioDeletedAt !== null ||
              meeting.buildVoiceProfiles !== wasEnabled ||
              transcript.revision !== revision
            ) {
              return false;
            }
            const previous = await this.readVoices(meetingId);
            const stored = (previous?.speakers ?? []).map((voice) => voice.speakerId).sort();
            if (JSON.stringify(stored) !== JSON.stringify([...baseSpeakerIds].sort())) {
              return false;
            }
            const allowed = async () => {
              signal.throwIfAborted();
              const valid = await stillAllowed();
              signal.throwIfAborted();
              return valid;
            };
            if (!(await allowed())) return false;
            const file = this.meetingPaths(meetingId).voices;
            const pending = `${file}.pending`;
            let committed = false;
            let changedFlag = false;
            try {
              await writeStagedVoices(pending, voices, { wasEnabled });
              this.reconcileVoiceRows(meetingId, transcript, voices);
              if (!(await allowed())) return false;
              if (voices.speakers.length > 0 && !wasEnabled) {
                changedFlag = true;
                await this.writeMeta(meetingId, { buildVoiceProfiles: true });
              }
              if (!(await allowed())) return false;
              await fs.rename(pending, file);
              committed = true;
              return true;
            } finally {
              if (!committed) {
                try {
                  await fs.rm(pending, { force: true });
                  this.settleRows(meetingId, transcript, previous);
                } finally {
                  if (changedFlag) {
                    await this.writeMeta(meetingId, { buildVoiceProfiles: wasEnabled });
                  }
                }
              }
            }
          },
          signal,
        ),
      signal,
    );
  }

  /** Null when the meeting has none. Throws `VOICES_CORRUPT` when the file is unusable. */
  readVoices(meetingId: string): Promise<VoicesFile | null> {
    return readVoicesFile(this.meetingPaths(meetingId).voices);
  }

  /** Removes the meeting's voices.json, for a re-run pass that no longer qualifies. */
  deleteVoices(meetingId: string): Promise<void> {
    return this.withLock(meetingId, async () => {
      // Suggestions name speakers of the old pass: they go with the voices.
      await fs.rm(this.meetingPaths(meetingId).suggestions, { force: true });
      await fs.rm(this.meetingPaths(meetingId).voices, { force: true });
    });
  }

  /** Replaces the meeting's voices (a re-run pass changes speaker ids). Mode 0600 like the rest. */
  saveVoices(meetingId: string, voices: VoicesFile): Promise<void> {
    return this.withLock(meetingId, async () => {
      await fs.rm(this.meetingPaths(meetingId).suggestions, { force: true });
      await writeVoicesFile(this.meetingPaths(meetingId).voices, voices);
    });
  }

  /**
   * Replaces the meeting's stored suggestions; an empty list removes the file. A pair the owner
   * already declined stays declined. Returns what was stored.
   */
  replaceSuggestions(
    meetingId: string,
    suggestions: StoredSuggestion[],
  ): Promise<StoredSuggestion[]> {
    return this.withLock(meetingId, async () => {
      if (getMeetingRow(this.db, meetingId) === null) return [];
      const file = this.meetingPaths(meetingId).suggestions;
      const declined = (await readSuggestionsFile(file)).filter((s) => s.status === 'declined');
      const merged = suggestions.map((s) =>
        declined.some((d) => d.speakerId === s.speakerId && d.profileId === s.profileId)
          ? { ...s, status: 'declined' as const }
          : s,
      );
      await writeSuggestionsFile(file, merged);
      return merged;
    });
  }

  /**
   * Open suggestions for one meeting, or for every meeting. Drops a speaker that is named,
   * merged or gone, a profile that is gone or unnamed, and a profile already linked to the
   * meeting. Declined ones are never listed.
   */
  async listSuggestions(
    meetingId?: string,
  ): Promise<{ meetingId: string; speakerId: string; profileId: string; profileName: string }[]> {
    const ids = meetingId === undefined ? this.listMeetings().map((row) => row.id) : [meetingId];
    const out: { meetingId: string; speakerId: string; profileId: string; profileName: string }[] =
      [];
    for (const id of ids) {
      try {
        const stored = (await readSuggestionsFile(this.meetingPaths(id).suggestions)).filter(
          (s) => s.status === 'pending',
        );
        if (stored.length === 0) continue;
        const transcript = await this.readTranscript(id);
        for (const s of stored) {
          const speaker = transcript.speakers.find((x) => x.id === s.speakerId);
          const profile = this.voiceProfiles.get(s.profileId);
          if (
            !speaker ||
            speaker.userNamed ||
            speaker.mergedInto !== null ||
            transcript.speakers.some((x) => x.mergedInto === s.speakerId) ||
            speaker.profileId !== null ||
            !profile ||
            profile.name === null ||
            profile.name.trim() === '' ||
            profile.meetingIds.includes(id)
          ) {
            continue;
          }
          out.push({
            meetingId: id,
            speakerId: s.speakerId,
            profileId: s.profileId,
            profileName: profile.name,
          });
        }
      } catch (error) {
        // One unreadable meeting must not hide the others.
        if (meetingId !== undefined) throw error;
        this.logger.log('warn', 'suggestions-unreadable', { meetingId: id, ...errorFields(error) });
      }
    }
    return out;
  }

  /** Marks one suggestion declined so it is not asked again. False when it is not stored. */
  declineSuggestion(meetingId: string, speakerId: string, profileId: string): Promise<boolean> {
    return this.withLock(meetingId, async () => {
      const file = this.meetingPaths(meetingId).suggestions;
      const stored = await readSuggestionsFile(file);
      const hit = stored.find((s) => s.speakerId === speakerId && s.profileId === profileId);
      if (!hit) return false;
      hit.status = 'declined';
      await writeSuggestionsFile(file, stored);
      return true;
    });
  }

  /** True when a pending suggestion for this speaker and profile is stored and still valid. */
  async hasSuggestion(meetingId: string, speakerId: string, profileId: string): Promise<boolean> {
    return (await this.listSuggestions(meetingId)).some(
      (s) => s.speakerId === speakerId && s.profileId === profileId,
    );
  }

  /** After a meeting's rows left: recompute what other meetings still support. Profile lock. */
  private async settleProfiles(profileIds: string[]): Promise<void> {
    if (profileIds.length === 0) return;
    try {
      await this.withLock(PROFILE_LOCK, async () =>
        this.voiceProfiles.recomputeProfiles(profileIds),
      );
    } catch (error) {
      this.logger.log('warn', 'voice-recompute-failed', errorFields(error));
    }
  }

  /** Keeps the Vocabulary list in step with "Remember correction", through undo and redo. */
  private syncVocabulary(meetingId: string, before: TranscriptFile, after: TranscriptFile): void {
    if (before.corrections === after.corrections) return;
    const old = new Map(before.corrections.map((c) => [c.id, c]));
    const seen = new Set<string>();
    for (const correction of after.corrections) {
      seen.add(correction.id);
      const previous = old.get(correction.id);
      if (previous === correction) continue;
      const wasKept = isAlive(previous) && previous?.remember === true;
      const isKept = isAlive(correction) && correction.remember;
      const sameTerm = previous?.replacement === correction.replacement;
      if (wasKept && (!isKept || !sameTerm)) {
        this.vocabulary.forgetCorrection(correction.id, correction.original.text);
      }
      if (isKept && (!wasKept || !sameTerm) && correction.replacement.trim() !== '') {
        this.vocabulary.remember({
          term: correction.replacement,
          misheard: [correction.original.text],
          context: { meetingId, correctionId: correction.id },
        });
      }
    }
    for (const previous of before.corrections) {
      if (!seen.has(previous.id) && previous.remember && isAlive(previous)) {
        this.vocabulary.forgetCorrection(previous.id, previous.original.text);
      }
    }
  }

  /** Repairs pending links; a one-time full scan covers older interrupted saves. */
  private async repairVocabulary(): Promise<void> {
    const initialized = this.settings.get('vocabulary.repairInitialized', false);
    const pending = this.settings.all();
    for (const row of this.listMeetings()) {
      const key = `vocabulary.pending.${row.id}`;
      if (initialized && pending[key] !== true) continue;
      let transcript: TranscriptFile;
      try {
        transcript = await this.readTranscript(row.id);
      } catch (error) {
        this.settings.set(key, true);
        this.logger.log('warn', 'vocabulary-repair-deferred', {
          meetingId: row.id,
          ...errorFields(error),
        });
        continue;
      }
      try {
        const active = new Map(
          transcript.corrections
            .filter((c) => c.state === 'active' && c.remember && c.replacement.trim() !== '')
            .map((c) => [c.id, c]),
        );
        for (const term of this.vocabulary.list()) {
          for (const context of term.contexts.filter((c) => c.meetingId === row.id)) {
            if (!active.has(context.correctionId)) {
              const gone = transcript.corrections.find((c) => c.id === context.correctionId);
              this.vocabulary.forgetCorrection(context.correctionId, gone?.original.text ?? '');
            }
          }
        }
        for (const correction of active.values()) {
          this.vocabulary.reconcileRemember({
            term: correction.replacement,
            misheard: [correction.original.text],
            context: { meetingId: row.id, correctionId: correction.id },
          });
        }
        this.settings.delete(key);
      } catch (error) {
        this.settings.set(key, true);
        this.logger.log('warn', 'vocabulary-repair-deferred', {
          meetingId: row.id,
          ...errorFields(error),
        });
      }
    }
    this.settings.set('vocabulary.repairInitialized', true);
  }

  /**
   * Repeated corrections worth offering as vocabulary. Reads transcripts one at a time, newest
   * first, only when called; nothing is cached and no file is changed.
   */
  async listVocabularySuggestions(): Promise<VocabularySuggestions> {
    const { groups, incomplete, truncated } = await this.scanSuggestions();
    return {
      suggestions: groups.map((group) => ({
        meetingId: group.meetingId,
        correctionId: group.correctionId,
        term: group.term,
        misheard: group.misheard,
        correctionCount: group.correctionCount,
        meetingCount: group.meetingCount,
      })),
      incomplete,
      truncated,
    };
  }

  /** Dismissed terms are kept as plain text and stay dismissed after their meetings are deleted. */
  dismissVocabularySuggestion(term: string): void {
    this.settings.dismissSuggestion(term);
  }

  /**
   * Remembers a suggestion's representative correction, keeping the correction itself and the
   * transcript text as they were. It is not a user edit, so the summary status is left alone.
   * Accepting twice changes nothing; the Undo entry it adds is the existing "Edit correction".
   */
  acceptVocabularySuggestion(
    meetingId: string,
    correctionId: string,
    expectedRevision?: number,
  ): Promise<TranscriptFile> {
    return this.changeTranscript(
      meetingId,
      async (current) => {
        const source = current.corrections.find((c) => c.id === correctionId);
        if (source === undefined || source.state !== 'active') {
          throw new CorrectionConflictError('The suggested correction changed');
        }
        if (source.remember) return current;
        const key = normalizeVocabularyTerm(source.replacement);
        const { groups } = await this.scanSuggestions();
        const stillSuggested = groups.some(
          (group) =>
            normalizeVocabularyTerm(group.term) === key &&
            group.correctionIds.includes(correctionId),
        );
        if (!stillSuggested) throw new CorrectionConflictError('The suggestion changed');
        const result = corrections.applyCorrection(current, {
          wordIds: source.wordIds,
          replacement: source.replacement,
          remember: true,
          now: this.nowIso(),
        });
        const { correction, transcript } = result;
        if (
          correction.id !== source.id ||
          transcript.corrections.length !== current.corrections.length ||
          transcript.segments !== current.segments
        ) {
          throw new CorrectionConflictError('The suggested correction changed');
        }
        return transcript;
      },
      { userEdit: false, ...(expectedRevision === undefined ? {} : { expectedRevision }) },
    );
  }

  private async scanSuggestions(): Promise<{
    groups: SuggestionGroup[];
    incomplete: boolean;
    truncated: boolean;
  }> {
    const ready = this.listMeetings().filter((row) => row.status === 'ready');
    let truncated = ready.length > SUGGESTION_MEETING_LIMIT;
    let incomplete = false;
    let budget = SUGGESTION_RECORD_LIMIT;
    const scanned: ScannedMeeting[] = [];
    for (const row of ready.slice(0, SUGGESTION_MEETING_LIMIT)) {
      if (budget <= 0) {
        truncated = true;
        break;
      }
      try {
        const active = (await this.readTranscript(row.id)).corrections.filter(
          (c) => c.state === 'active',
        );
        if (active.length > budget) truncated = true;
        scanned.push({ meetingId: row.id, corrections: active.slice(0, budget) });
        budget -= Math.min(active.length, budget);
      } catch (error) {
        incomplete = true;
        this.logger.log('warn', 'vocabulary-suggestions-skipped', {
          meetingId: row.id,
          ...errorFields(error),
        });
      }
    }
    const remembered = new Set(
      this.vocabulary.list().map((item) => normalizeVocabularyTerm(item.term)),
    );
    const dismissed = new Set(this.settings.getDismissedSuggestions());
    const groups = buildSuggestionGroups(
      scanned,
      (term, replacements) =>
        remembered.has(term) ||
        dismissed.has(term) ||
        [term, ...replacements].some((text) => this.vocabulary.isDeleted(text)),
    );
    return { groups, incomplete, truncated };
  }

  /** The words around a remembered correction, read from its meeting's file. */
  async vocabularyContext(
    ref: VocabularyContextRef,
    wordsEachSide = 6,
  ): Promise<{ before: string; after: string } | null> {
    if (getMeetingRow(this.db, ref.meetingId) === null) return null;
    const transcript = await this.readTranscript(ref.meetingId);
    const tokens = corrections.resolveDisplay(transcript).flatMap((segment) => segment.tokens);
    const at = tokens.findIndex((token) => token.correctionId === ref.correctionId);
    if (at === -1) return null;
    const join = (from: number, to: number): string =>
      tokens
        .slice(Math.max(0, from), to)
        .map((token) => token.text)
        .join(' ');
    return { before: join(at - wordsEachSide, at), after: join(at + 1, at + 1 + wordsEachSide) };
  }

  async readSummary(meetingId: string): Promise<SummaryFile | null> {
    const loaded = await loadDocument(SUMMARY_FORMAT, this.meetingPaths(meetingId).summary);
    return loaded?.doc ?? null;
  }

  private async flagSummaryOutdated(meetingId: string, reprocessed = false): Promise<void> {
    const file = this.meetingPaths(meetingId).summary;
    const loaded = await loadDocument(SUMMARY_FORMAT, file);
    if (loaded === null || (loaded.doc.outdated && (!reprocessed || loaded.doc.reprocessed)))
      return;
    const next = {
      ...loaded.doc,
      outdated: true,
      ...(reprocessed ? { reprocessed: true } : {}),
      revision: loaded.doc.revision + 1,
    };
    await saveDocument(file, next, loaded.fileVersion);
  }

  /** Saves a user edit to the summary. Mark edited items `edited: true` to protect them. */
  updateSummary(
    meetingId: string,
    change: (current: SummaryFile) => SummaryFile,
  ): Promise<SummaryFile> {
    return this.withLock(meetingId, async () => {
      const file = this.meetingPaths(meetingId).summary;
      const loaded = await loadDocument(SUMMARY_FORMAT, file);
      if (loaded === null) throw new StorageError('NO_SUMMARY', 'This meeting has no summary');
      const next = { ...change(loaded.doc), revision: loaded.doc.revision + 1 };
      await saveDocument(file, next, loaded.fileVersion);
      return next;
    });
  }

  /**
   * Stores a generated summary. User-edited items carry over and the outdated flag clears. Pass
   * `readRevision`, the transcript revision the summary was made from: if the transcript has moved
   * on, nothing is saved and `StaleRevisionError` is thrown.
   */
  saveGeneratedSummary(
    meetingId: string,
    generated: Omit<
      SummaryFile,
      'schemaVersion' | 'meetingId' | 'revision' | 'outdated' | 'transcriptRevision'
    >,
    readRevision?: number,
  ): Promise<SummaryFile> {
    return this.withLock(meetingId, async () => {
      const file = this.meetingPaths(meetingId).summary;
      const loaded = await loadDocument(SUMMARY_FORMAT, file);
      const transcript = await this.readTranscript(meetingId);
      if (readRevision !== undefined && readRevision !== transcript.revision) {
        throw new StaleRevisionError(readRevision, transcript.revision);
      }
      const fresh: SummaryFile = {
        ...generated,
        schemaVersion: 3,
        meetingId,
        revision: 0,
        transcriptRevision: transcript.revision,
        outdated: false,
      };
      const merged = mergeRegeneratedSummary(loaded?.doc ?? null, fresh);
      const next = { ...merged, revision: merged.revision + 1 };
      await saveDocument(file, next, loaded?.fileVersion ?? null);
      return next;
    });
  }

  async readChatNotes(meetingId: string): Promise<ChatNotesFile | null> {
    const loaded = await loadDocument(CHAT_NOTES_FORMAT, this.meetingPaths(meetingId).chatNotes);
    return loaded?.doc ?? null;
  }

  /** Replaces the meeting's notes, unless the transcript has moved on from the revision they cite. */
  saveChatNotes(
    meetingId: string,
    notes: Omit<ChatNotesFile, 'schemaVersion' | 'meetingId'>,
  ): Promise<ChatNotesFile> {
    return this.withLock(meetingId, async () => {
      const { revision } = await this.readTranscript(meetingId);
      if (revision !== notes.transcriptRevision) {
        throw new StaleRevisionError(notes.transcriptRevision, revision);
      }
      const doc: ChatNotesFile = { ...notes, schemaVersion: 1, meetingId };
      await saveDocument(this.meetingPaths(meetingId).chatNotes, doc, null);
      return doc;
    });
  }

  /** Null when the meeting has no such note. */
  removeChatNote(meetingId: string, noteId: string): Promise<ChatNotesFile | null> {
    return this.withLock(meetingId, async () => {
      const file = this.meetingPaths(meetingId).chatNotes;
      const loaded = await loadDocument(CHAT_NOTES_FORMAT, file);
      if (!loaded?.doc.items.some((item) => item.id === noteId)) return null;
      const next = { ...loaded.doc, items: loaded.doc.items.filter((item) => item.id !== noteId) };
      await saveDocument(file, next, loaded.fileVersion);
      return next;
    });
  }

  deleteChatNotes(meetingId: string): Promise<void> {
    return this.withLock(meetingId, () =>
      fs.rm(this.meetingPaths(meetingId).chatNotes, { force: true }),
    );
  }

  /** Title and date come from the index; transcript text comes from reading each file. */
  async search(query: string, options: SearchOptions = {}): Promise<SearchOutcome> {
    const dates = {
      ...(options.fromDate !== undefined && { fromDate: options.fromDate }),
      ...(options.toDate !== undefined && { toDate: options.toDate }),
    };
    const rows = findMeetingRows(this.db, dates).filter(
      (row) => row.status !== 'importing' && (!options.origin || row.source === options.origin),
    );
    const trimmed = query.trim();
    const indexed = new Set(
      findMeetingRows(this.db, { ...dates, text: trimmed }).map((row) => row.id),
    );
    const found = new Map<string, SearchResult>();
    const skippedMeetingIds: string[] = [];
    const limit = options.hitsPerMeeting ?? 20;

    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < rows.length) {
        if (options.signal?.aborted === true) return;
        const row = rows[next] as MeetingRow;
        next += 1;
        const matchedIn: SearchResult['matchedIn'] = indexed.has(row.id) ? ['title or date'] : [];
        let hits: TranscriptHit[] = [];
        let hitCount = 0;
        try {
          ({ hits, total: hitCount } = searchTranscript(
            await this.readTranscript(row.id),
            trimmed,
            limit,
            options.hide,
          ));
        } catch (error) {
          skippedMeetingIds.push(row.id);
          this.logger.log('warn', 'search-skipped-meeting', {
            meetingId: row.id,
            ...errorFields(error),
          });
        }
        if (hitCount > 0) matchedIn.push('transcript');
        if (matchedIn.length > 0) found.set(row.id, { meeting: row, matchedIn, hits, hitCount });
      }
    };
    await Promise.all(Array.from({ length: SEARCH_CONCURRENCY }, worker));
    // Keep the list's own order, whatever order the files finished reading.
    const results = rows.flatMap((row) => found.get(row.id) ?? []);
    return { results, skippedMeetingIds };
  }

  /**
   * Removes the folder, index entries and cached files, then checks that nothing remains.
   * The folder is first renamed away in one step, so a crash leaves either a whole meeting or a
   * `.deleting-` folder that the next open finishes, never a half-deleted meeting in the list.
   * On failure nothing is reported as gone: `ok` is false and `remaining` says what is left.
   */
  async deleteMeeting(
    meetingId: string,
    importCleanup = false,
    removeLearnedData = false,
  ): Promise<DeleteReport> {
    const { report, soleProfiles, contributed } = await this.withLock(meetingId, () =>
      this.deleteMeetingLocked(meetingId, importCleanup, removeLearnedData),
    );
    await this.settleProfiles(contributed);
    if (!report.learned) return report;
    // Lock order is always the global profile lock first, never taken while a meeting lock is
    // held here: profile matching holds the global lock and then waits for a meeting lock.
    for (const id of soleProfiles) {
      try {
        const changes = await this.removeOrphanProfile(id);
        if (changes) {
          report.learned.transcriptChanges.push(...changes);
          report.learned.profiles += 1;
        }
      } catch (error) {
        report.learned.profilesFailed += 1;
        this.logger.log('warn', 'learned-profile-not-removed', errorFields(error));
      }
    }
    return report;
  }

  private async deleteMeetingLocked(
    meetingId: string,
    importCleanup: boolean,
    removeLearnedData: boolean,
  ): Promise<{ report: DeleteReport; soleProfiles: string[]; contributed: string[] }> {
    const row = this.requireRow(meetingId);
    await this.assertDeletionIdle(row, importCleanup);
    const contributed = this.voiceProfiles.contributedProfileIds(meetingId);
    // Chosen before the index links go. Anything another meeting also supports is kept.
    const soleTerms = removeLearnedData ? this.vocabulary.termsOnlyFrom(meetingId) : [];
    const soleProfiles = removeLearnedData
      ? this.voiceProfiles
          .list()
          .filter((p) => p.meetingIds.length === 1 && p.meetingIds[0] === meetingId)
          .map((p) => p.id)
      : [];
    const remaining = await this.removeMeeting(meetingId, row.folder, soleTerms);
    const ok = remaining.length === 0;
    this.logger.log(ok ? 'info' : 'error', 'meeting-deleted', {
      meetingId,
      ok,
      leftCount: remaining.length,
    });
    const gone = removeLearnedData && getMeetingRow(this.db, meetingId) === null;
    const report: DeleteReport = { meetingId, ok, remaining };
    if (gone) {
      report.learned = {
        profiles: 0,
        terms: soleTerms.length,
        profilesFailed: 0,
        transcriptChanges: [],
      };
    }
    const removed = getMeetingRow(this.db, meetingId) === null;
    return {
      report,
      soleProfiles: gone ? soleProfiles : [],
      contributed: removed ? contributed : [],
    };
  }

  /** Removes a profile only if no meeting still links it, checked under the global lock. */
  private removeOrphanProfile(
    profileId: string,
  ): Promise<{ before: TranscriptFile; after: TranscriptFile }[] | null> {
    return this.withLock(PROFILE_LOCK, async () => {
      const profile = this.voiceProfiles.get(profileId);
      if (!profile || profile.meetingIds.length > 0) return null;
      return this.unlinkVoiceProfile(profileId);
    });
  }

  /** Conservatively refuse deletion whenever a writer may still own the meeting. */
  private async assertDeletionIdle(row: MeetingRow, importCleanup = false): Promise<void> {
    if (
      row.status === 'recording' ||
      (row.status === 'importing' && !importCleanup) ||
      row.status === 'finalPassRunning'
    ) {
      throw new StorageError('ACTIVE_MEETING', 'Stop the meeting operation before deleting.');
    }
    const lock = path.join(meetingFolderPath(this.paths, row.folder), 'audio', 'writer.lock');
    if (await exists(lock)) {
      throw new StorageError('ACTIVE_MEETING', 'Audio recording may still be writing.');
    }
  }

  /** Cancels an import. The user's original file is outside the library and is not touched. */
  discardImport(meetingId: string): Promise<DeleteReport> {
    return this.deleteMeeting(meetingId, true);
  }

  private async removeMeeting(
    meetingId: string,
    folderName: string,
    termIdsToForget: string[] = [],
  ): Promise<string[]> {
    const folder = meetingFolderPath(this.paths, folderName);
    const trash = path.join(this.paths.meetings, `${DELETING_PREFIX}${meetingId}`);
    const cache = meetingCachePath(this.paths, meetingId);
    const problems: string[] = [];

    let movedFromLibrary = false;
    try {
      if (await exists(folder)) await renameWithRetry(folder, trash);
      movedFromLibrary = true;
    } catch (error) {
      this.logger.log('error', 'meeting-delete-step-failed', {
        step: 'rename',
        ...errorFields(error),
      });
    }
    if (movedFromLibrary) {
      try {
        await fs.rm(trash, RM_OPTIONS);
      } catch (error) {
        this.logger.log('error', 'meeting-delete-step-failed', {
          step: 'trash',
          ...errorFields(error),
        });
      }
    }
    await fs.rm(cache, RM_OPTIONS).catch((error: unknown) => {
      this.logger.log('error', 'meeting-delete-step-failed', {
        step: 'cache',
        ...errorFields(error),
      });
    });
    // The list must not offer a meeting whose folder has gone, and must not lose one still there.
    if (movedFromLibrary) {
      // Before the history sweep below, so the undo entries that mention this meeting go too.
      for (const id of termIdsToForget) this.vocabulary.delete(id);
      deleteMeetingRows(this.db, meetingId);
      this.vocabulary.discardMeetingHistory(meetingId);
      this.settings.delete(`vocabulary.pending.${meetingId}`);
    }

    for (const target of [folder, trash, cache]) {
      if (await exists(target)) problems.push(target);
    }
    const index = indexTraces(this.db, meetingId);
    const upgrades = await this.indexUpgradeCopies();
    const copies = await this.foldersHolding(meetingId);
    problems.push(...index, ...upgrades, ...copies);
    if (problems.length > 0) {
      // Fixed categories only: never log paths, meeting titles or leftover file names.
      this.logger.log('error', 'meeting-delete-residue', {
        meetingId,
        meetingDirLeft: problems.includes(folder),
        trashLeft: problems.includes(trash),
        cacheLeft: problems.includes(cache),
        indexCount: index.length,
        upgradeCount: upgrades.length,
        copyCount: copies.length,
      });
    }
    return [...new Set(problems)];
  }

  /** A prior upgrade copy may still contain this meeting's index records. */
  private async indexUpgradeCopies(): Promise<string[]> {
    const parent = path.dirname(this.paths.index);
    const prefix = `${path.basename(this.paths.index)}.upgrade-`;
    return (await fs.readdir(parent))
      .filter(
        (name) =>
          name.startsWith(prefix) &&
          name !== `${path.basename(this.paths.index)}.upgrade-state.json` &&
          name !== `${path.basename(this.paths.index)}.upgrade-state.json.tmp`,
      )
      .map((name) => path.join(parent, name));
  }

  /** Copies the user made count as "left behind", so the check looks at every meeting.json. */
  private async foldersHolding(meetingId: string): Promise<string[]> {
    const names = await fs.readdir(this.paths.meetings);
    const found: string[] = [];
    for (const name of names) {
      if (name.startsWith('.')) continue;
      const folder = meetingFolderPath(this.paths, name);
      const loaded = await loadDocument(MEETING_FORMAT, meetingPaths(folder).meta).catch(
        () => null,
      );
      if (loaded?.doc.id === meetingId) found.push(folder);
    }
    return found;
  }

  /** Removes a meeting's audio and anything derived from it. Transcript and summary stay. */
  async deleteAudio(meetingId: string): Promise<DeleteReport> {
    const { report, contributed } = await this.withLock(PROFILE_LOCK, () =>
      this.withLock(meetingId, () => this.deleteAudioLocked(meetingId)),
    );
    await this.settleProfiles(contributed);
    return report;
  }

  private async deleteAudioLocked(
    meetingId: string,
  ): Promise<{ report: DeleteReport; contributed: string[] }> {
    {
      const row = this.requireRow(meetingId);
      await this.assertDeletionIdle(row);
      // Voice data derives from the audio: it goes first and must be fully gone before the audio
      // is touched, so voice data never outlives its audio. Each step is tried even if the other
      // fails; any failure stops the delete with ok=false and leaves the audio for a retry.
      const voicesPath = this.meetingPaths(meetingId).voices;
      const derivedPaths = [
        this.meetingPaths(meetingId).suggestions,
        voicesPath,
        `${voicesPath}.pending`,
        `${voicesPath}.invalidated`,
      ];
      let contributed: string[] = [];
      let voiceLeft = false;
      for (const target of derivedPaths) {
        try {
          await fs.rm(target, { force: true });
        } catch (error) {
          voiceLeft = true;
          this.logger.log('error', 'voices-delete-failed', errorFields(error));
        }
        if (await exists(target)) voiceLeft = true;
      }
      try {
        contributed = this.voiceProfiles.dropMeetingContributions(meetingId);
      } catch (error) {
        voiceLeft = true;
        this.logger.log('error', 'voices-delete-failed', errorFields(error));
      }
      if (voiceLeft) {
        this.logger.log('error', 'audio-deleted', { meetingId, ok: false });
        return { report: { meetingId, ok: false, remaining: [voicesPath] }, contributed };
      }
      const files = this.meetingPaths(meetingId);
      const cache = meetingCachePath(this.paths, meetingId);
      const remaining: string[] = [];
      for (const target of [files.audio, cache]) {
        try {
          await fs.rm(target, RM_OPTIONS);
        } catch (error) {
          this.logger.log('error', 'audio-delete-step-failed', errorFields(error));
        }
        if (await exists(target)) remaining.push(target);
      }
      const ok = remaining.length === 0;
      if (ok && row.audioDeletedAt === null) {
        await this.writeMeta(meetingId, { audioDeletedAt: this.nowIso() });
      }
      this.logger.log(ok ? 'info' : 'error', 'audio-deleted', { meetingId, ok });
      return { report: { meetingId, ok, remaining }, contributed };
    }
  }

  /** What auto-delete would remove now. For the Settings screen to show before a change. */
  previewAutoDelete(): MeetingRow[] {
    const { period, scope } = this.settings.getAutoDelete();
    if (period === 'never') return [];
    const cutoff = this.clock().getTime() - PERIOD_DAYS[period] * DAY_MS;
    return this.listMeetings().filter((row) => {
      // Counts from when the meeting entered the library: an imported file can have an old date.
      const created = Date.parse(row.createdAt);
      if (Number.isNaN(created) || created > cutoff) return false;
      if (!RETAINED_STATUSES.includes(row.status)) return false;
      return scope === 'meeting' || row.audioDeletedAt === null;
    });
  }

  /** Waits out any recording, which has priority over disk work. */
  runAutoDelete(
    beforeDelete?: (meetingId: string) => void | Promise<void>,
  ): Promise<AutoDeleteRun> {
    if (this.autoDeletionInFlight) return this.autoDeletionInFlight;
    const run = this.runAutoDeleteOnce(beforeDelete);
    this.autoDeletionInFlight = run;
    void run
      .finally(() => {
        if (this.autoDeletionInFlight === run) this.autoDeletionInFlight = null;
      })
      .catch(() => undefined);
    return run;
  }

  private async runAutoDeleteOnce(
    beforeDelete?: (meetingId: string) => void | Promise<void>,
  ): Promise<AutoDeleteRun> {
    const { scope } = this.settings.getAutoDelete();
    if (this.listMeetings().some((row) => row.status === 'recording')) {
      return { scope, deferred: true, results: [] };
    }
    const results: DeleteReport[] = [];
    for (const row of this.previewAutoDelete()) {
      let phase: 'beforeDelete' | 'delete' = 'beforeDelete';
      try {
        await beforeDelete?.(row.id);
        phase = 'delete';
        const remove = scope === 'audio' ? this.deleteAudio(row.id) : this.deleteMeeting(row.id);
        results.push(await remove);
      } catch (error) {
        this.logger.log('error', 'auto-delete-failed', {
          meetingId: row.id,
          phase,
          ...errorFields(error),
        });
        results.push({ meetingId: row.id, ok: false, remaining: [row.folder] });
      }
    }
    return { scope, deferred: false, results };
  }

  /** Runs now and then on a timer. Returns a stop function. */
  startAutoDeleteSchedule(
    intervalMs = 6 * 3_600_000,
    beforeDelete?: (meetingId: string) => void | Promise<void>,
    runImmediately = true,
  ): () => void {
    let running = false;
    const tick = (): void => {
      if (running) return;
      running = true;
      this.scheduledDeletion = this.runAutoDelete(beforeDelete)
        .then(() => undefined)
        .catch((error: unknown) => {
          this.logger.log('error', 'auto-delete-failed', errorFields(error));
        })
        .finally(() => {
          running = false;
        });
    };
    if (runImmediately) tick();
    const timer = setInterval(tick, intervalMs);
    timer.unref();
    return () => clearInterval(timer);
  }

  /** Open-time cleanup, before anything else runs, so no lock is needed. */
  private deleteRowsAndSettle(meetingId: string): void {
    const contributed = this.voiceProfiles.contributedProfileIds(meetingId);
    deleteMeetingRows(this.db, meetingId);
    this.voiceProfiles.recomputeProfiles(contributed);
  }

  /** Brings the index back in line with the folders, which win any disagreement. */
  async reconcile(): Promise<ReconcileReport> {
    const report: ReconcileReport = {
      added: [],
      removed: [],
      updated: [],
      discardedImports: [],
      finishedDeletes: [],
      interruptedRecordings: [],
      interruptedFinalPasses: [],
      unreadableFolders: [],
    };
    await removeTempFiles(this.paths.root);
    const seen = new Map<string, { meta: MeetingMeta; folder: string }>();

    for (const entry of await fs.readdir(this.paths.meetings, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const name = entry.name;
      if (name.startsWith(DELETING_PREFIX)) {
        const meetingId = name.slice(DELETING_PREFIX.length);
        await fs.rm(path.join(this.paths.meetings, name), RM_OPTIONS);
        this.deleteRowsAndSettle(meetingId);
        this.vocabulary.discardMeetingHistory(meetingId);
        await fs.rm(meetingCachePath(this.paths, meetingId), RM_OPTIONS);
        report.finishedDeletes.push(meetingId);
        continue;
      }
      if (name.startsWith('.')) continue;

      const folder = meetingFolderPath(this.paths, name);
      await removeTempFiles(folder);
      let meta: MeetingMeta | null;
      try {
        meta = (await loadDocument(MEETING_FORMAT, meetingPaths(folder).meta))?.doc ?? null;
      } catch {
        report.unreadableFolders.push(name);
        continue;
      }
      if (meta === null) {
        // A crash during create leaves empty folders; anything else might be someone's audio.
        if (await hasAnyFile(folder)) report.unreadableFolders.push(name);
        else await fs.rm(folder, RM_OPTIONS);
        continue;
      }
      if (seen.has(meta.id)) {
        report.unreadableFolders.push(name);
        continue;
      }
      seen.set(meta.id, { meta, folder: name });
    }

    for (const row of this.listMeetings()) {
      if (!seen.has(row.id)) {
        this.deleteRowsAndSettle(row.id);
        this.vocabulary.discardMeetingHistory(row.id);
        await fs.rm(meetingCachePath(this.paths, row.id), RM_OPTIONS);
        report.removed.push(row.id);
      }
    }
    for (const { meta, folder } of seen.values()) {
      if (meta.status === 'importing') {
        await this.removeMeeting(meta.id, folder);
        report.discardedImports.push(meta.id);
        continue;
      }
      if (meta.status === 'recording') report.interruptedRecordings.push(meta.id);
      if (meta.status === 'finalPassRunning') report.interruptedFinalPasses.push(meta.id);
      const row = getMeetingRow(this.db, meta.id);
      if (row === null) report.added.push(meta.id);
      else if (
        row.folder !== folder ||
        row.title !== meta.title ||
        row.date !== meta.date ||
        row.status !== meta.status ||
        row.durationMs !== meta.durationMs ||
        row.audioDeletedAt !== meta.audioDeletedAt
      ) {
        report.updated.push(meta.id);
      }
      upsertMeeting(this.db, meta, folder);
    }

    // Cached files of meetings that no longer exist.
    for (const name of await fs.readdir(this.paths.cache)) {
      if (!seen.has(name)) await fs.rm(path.join(this.paths.cache, name), RM_OPTIONS);
    }
    this.logger.log('info', 'library-reconciled', {
      added: report.added.length,
      removed: report.removed.length,
      updated: report.updated.length,
      unreadable: report.unreadableFolders.length,
    });
    return report;
  }
}

/** Points at the library, which the user can place anywhere; lives in the app's config folder. */
export async function readLibraryLocation(configDir: string, defaultRoot: string): Promise<string> {
  try {
    const text = await fs.readFile(path.join(configDir, 'library-location.json'), 'utf8');
    const { root } = JSON.parse(text) as { root?: unknown };
    return typeof root === 'string' && root !== '' ? root : defaultRoot;
  } catch {
    return defaultRoot;
  }
}

export async function writeLibraryLocation(configDir: string, root: string): Promise<void> {
  await fs.mkdir(configDir, { recursive: true });
  await atomicWriteFile(path.join(configDir, 'library-location.json'), JSON.stringify({ root }));
}
