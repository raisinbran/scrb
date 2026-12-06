import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { ContractError, type AppSettings } from '@scrb/contracts';
import { atomicWriteFile, StorageError, writeLibraryLocation } from '@scrb/storage';
import {
  cleanupStaging,
  copyLibraryToStaging,
  inspectLibraryDestination,
  LibraryMoveError,
  publishStagedLibrary,
  rejectSymlinkPath,
  removeStagingMarkerIfMatches,
  verifyExistingLibrary,
} from '@scrb/storage';

const execFileAsync = promisify(execFile);
export const STORAGE_MOVE_JOURNAL = 'storage-move-journal.json';
const STAGING_PREFIX = '.scribe-library-move-';

type JournalPhase = 'copying' | 'verified' | 'published' | 'using-existing' | 'switched';

interface StorageMoveJournal {
  version: 1;
  id: string;
  sourceRoot: string;
  destinationRoot: string;
  stagingRoot: string | null;
  phase: JournalPhase;
}

export class StorageMoveInterruption extends Error {
  readonly at: string;

  constructor(at: string) {
    super(`Injected storage-move interruption at ${at}`);
    this.at = at;
    this.name = 'StorageMoveInterruption';
  }
}

export interface StorageMoveConfirmation {
  sourceRoot: string;
  destinationRoot: string;
  existingLibrary: boolean;
  cloudWarning: boolean;
}

export interface StorageMoveDependencies {
  sourceRoot: string;
  userData: string;
  currentSettings(): AppSettings;
  busyReason(): string | null;
  chooseFolder(): Promise<string | null>;
  confirm(input: StorageMoveConfirmation): Promise<boolean>;
  showCopyStarted(): Promise<void>;
  isOwnedByCurrentUser(directory: string): Promise<boolean>;
  backupIndex(destination: string): Promise<void>;
  writeLibraryLocation(root: string): Promise<void>;
  readLibraryLocation(): Promise<string>;
  pauseAutoDelete(): () => void;
  requestRelaunch(): void;
  setLocked?(locked: boolean): void;
  /** True from the start of a move until its copy and pointer write are over, even if it fails. */
  setActive?(active: boolean): void;
  onStep?(step: string): void | Promise<void>;
  log?(level: 'info' | 'warn' | 'error', event: string): void;
}

function conflict(message: string): ContractError {
  return new ContractError({ code: 'conflict', message });
}

function samePath(first: string, second: string): boolean {
  const a = path.resolve(first);
  const b = path.resolve(second);
  return path.relative(a, b) === '';
}

function stagingPath(destinationRoot: string, id: string): string {
  return path.join(path.dirname(destinationRoot), `${STAGING_PREFIX}${id}`);
}

async function writeJournal(userData: string, journal: StorageMoveJournal): Promise<void> {
  await atomicWriteFile(path.join(userData, STORAGE_MOVE_JOURNAL), JSON.stringify(journal));
}

export function createStorageLocationHandler(deps: StorageMoveDependencies) {
  let running = false;
  let switched = false;
  const requestRelaunch = (): void => {
    try {
      deps.requestRelaunch();
    } catch {
      deps.log?.('error', 'storage-move-relaunch-failed');
    }
  };

  return async (): Promise<AppSettings> => {
    if (running) throw conflict('A storage move is already running.');
    const busy = deps.busyReason();
    if (busy) throw conflict(`The library cannot move while ${busy}.`);
    running = true;
    switched = false;
    deps.setLocked?.(true);
    deps.setActive?.(true);
    const resumeAutoDelete = deps.pauseAutoDelete();
    let journal: StorageMoveJournal | null = null;
    let ownsJournal = false;
    let preserveRecoveryState = false;
    let pointerWriteAttempted = false;

    try {
      const chosen = await deps.chooseFolder();
      if (!chosen) return deps.currentSettings();
      // Check the folder exactly as picked: realpath would resolve a link away and hide it.
      await rejectSymlinkPath(chosen);
      const destinationInput = await fs.realpath(chosen);
      const sourceInput = await fs.realpath(deps.sourceRoot);
      if (samePath(destinationInput, sourceInput)) return deps.currentSettings();

      const checked = await inspectLibraryDestination({
        sourceRoot: sourceInput,
        destinationRoot: destinationInput,
        isOwnedByCurrentUser: deps.isOwnedByCurrentUser,
      });
      const cloudWarning = await looksLikeSyncFolder(destinationInput);
      if (
        !(await deps.confirm({
          sourceRoot: checked.sourceRoot,
          destinationRoot: checked.destinationRoot,
          existingLibrary: checked.kind === 'existing-library',
          cloudWarning,
        }))
      ) {
        return deps.currentSettings();
      }

      const journalFile = path.join(deps.userData, STORAGE_MOVE_JOURNAL);
      try {
        await fs.access(journalFile);
        throw conflict('An earlier storage move needs review before another can start.');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }

      const id = randomUUID();
      journal = {
        version: 1,
        id,
        sourceRoot: checked.sourceRoot,
        destinationRoot: checked.destinationRoot,
        stagingRoot: checked.kind === 'empty' ? stagingPath(checked.destinationRoot, id) : null,
        phase: checked.kind === 'empty' ? 'copying' : 'using-existing',
      };
      await writeJournal(deps.userData, journal);
      ownsJournal = true;
      await deps.onStep?.('journal-written');

      if (checked.kind === 'existing-library') {
        await verifyExistingLibrary(checked.destinationRoot);
      } else {
        const copyPromise = copyLibraryToStaging({
          id,
          sourceRoot: checked.sourceRoot,
          destinationRoot: checked.destinationRoot,
          backupIndex: deps.backupIndex,
          onStep: (step) => deps.onStep?.(step),
          preserveStagingOnError: (error) => error instanceof StorageMoveInterruption,
        });
        void deps.showCopyStarted().catch(() => undefined);
        const copy = await copyPromise;
        await deps.onStep?.('copy-complete');
        journal = { ...journal, phase: 'verified' };
        await writeJournal(deps.userData, journal);
        await deps.onStep?.('verified');
        await publishStagedLibrary(copy);
        journal = { ...journal, phase: 'published' };
        await writeJournal(deps.userData, journal);
        await deps.onStep?.('published');
      }

      await deps.onStep?.('before-pointer-write');
      const activeRoot = await deps.readLibraryLocation();
      if (!samePath(activeRoot, checked.sourceRoot)) {
        throw conflict('The active library location changed. Restart Scribe before moving it.');
      }
      pointerWriteAttempted = true;
      await deps.writeLibraryLocation(checked.destinationRoot);
      switched = true;
      preserveRecoveryState = true;
      journal = { ...journal, phase: 'switched' };
      await writeJournal(deps.userData, journal).catch(() => {
        deps.log?.('warn', 'storage-move-journal-update-failed');
      });
      await deps.onStep?.('pointer-written');
      requestRelaunch();
      return { ...deps.currentSettings(), storageLocation: checked.destinationRoot };
    } catch (error) {
      if (error instanceof StorageMoveInterruption) {
        preserveRecoveryState = true;
        throw error;
      }
      if (!switched && pointerWriteAttempted) {
        const activeRoot = await deps.readLibraryLocation().catch(() => null);
        if (activeRoot === null) {
          preserveRecoveryState = true;
          requestRelaunch();
          throw conflict('Scribe is restarting to recover the storage move.');
        }
        if (journal && samePath(activeRoot, journal.destinationRoot)) switched = true;
      }
      if (switched) {
        preserveRecoveryState = true;
        requestRelaunch();
        return {
          ...deps.currentSettings(),
          storageLocation: journal?.destinationRoot ?? deps.currentSettings().storageLocation,
        };
      }
      let stagingNeedsRecovery = false;
      if (journal?.stagingRoot) {
        const cleaned = await cleanupStaging(journal.stagingRoot, journal.id);
        if (!cleaned) {
          stagingNeedsRecovery = await fs
            .access(journal.stagingRoot)
            .then(() => true)
            .catch(() => false);
        }
      }
      if (stagingNeedsRecovery) deps.log?.('warn', 'storage-move-staging-retained');
      if (ownsJournal && !stagingNeedsRecovery) {
        await fs
          .rm(path.join(deps.userData, STORAGE_MOVE_JOURNAL), { force: true })
          .catch(() => undefined);
      }
      if (error instanceof ContractError) throw error;
      if (error instanceof LibraryMoveError) throw conflict(error.message);
      throw conflict('Scribe could not move the library. The original library remains in use.');
    } finally {
      deps.setActive?.(false);
      if (!preserveRecoveryState) {
        deps.setLocked?.(false);
        running = false;
        resumeAutoDelete();
      }
    }
  };
}

export async function looksLikeSyncFolder(directory: string): Promise<boolean> {
  if (/one\s?drive|dropbox|icloud|google\s?drive|clouddocs|mobile documents/i.test(directory)) {
    return true;
  }
  const markers = ['.dropbox.cache', '.shortcut-targets-by-id'];
  for (let current = path.resolve(directory); ; current = path.dirname(current)) {
    for (const marker of markers) {
      try {
        await fs.access(path.join(current, marker));
        return true;
      } catch {
        // Continue through the selected folder's ancestors and the provider marker allowlist.
      }
    }
    const parent = path.dirname(current);
    if (parent === current) return false;
  }
}

export function isSameWindowsUser(ownerSid: string, currentSid: string): boolean {
  return ownerSid.toUpperCase() === currentSid.toUpperCase();
}

export async function isOwnedByCurrentUser(directory: string): Promise<boolean> {
  if (process.platform === 'win32') {
    const script = [
      '$current = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value',
      '$ownerName = (Get-Acl -LiteralPath $env:SCRB_SELECTED_FOLDER).Owner',
      '$owner = ([System.Security.Principal.NTAccount]::new($ownerName)).Translate([System.Security.Principal.SecurityIdentifier]).Value',
      '"$owner|$current"',
    ].join('; ');
    try {
      const result = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', script],
        {
          windowsHide: true,
          env: { ...process.env, SCRB_SELECTED_FOLDER: directory },
        },
      );
      const [ownerSid, currentSid] = result.stdout.trim().split('|');
      return (
        ownerSid !== undefined &&
        currentSid !== undefined &&
        isSameWindowsUser(ownerSid, currentSid)
      );
    } catch {
      return false;
    }
  }
  if (typeof process.getuid !== 'function') return false;
  const info = await fs.stat(directory);
  return info.uid === process.getuid();
}

function isJournal(value: unknown): value is StorageMoveJournal {
  if (!value || typeof value !== 'object') return false;
  const journal = value as Partial<StorageMoveJournal>;
  return (
    journal.version === 1 &&
    typeof journal.id === 'string' &&
    /^[0-9a-f-]{36}$/i.test(journal.id) &&
    typeof journal.sourceRoot === 'string' &&
    typeof journal.destinationRoot === 'string' &&
    (journal.stagingRoot === null || typeof journal.stagingRoot === 'string') &&
    ['copying', 'verified', 'published', 'using-existing', 'switched'].includes(journal.phase ?? '')
  );
}

export class StorageMoveDestinationError extends StorageError {
  readonly sourceRoot: string;
  readonly destinationRoot: string;

  constructor(sourceRoot: string, destinationRoot: string) {
    super(
      'STORAGE_MOVE_DESTINATION_UNVERIFIED',
      'The new library location is missing or incomplete after a storage move. The move record was kept.',
    );
    this.sourceRoot = sourceRoot;
    this.destinationRoot = destinationRoot;
  }
}

/**
 * Throws StorageMoveDestinationError when the pointer already names a destination that no
 * longer verifies, so Library.open never creates an empty library there. The journal stays.
 */
export async function recoverStorageMoveJournal(
  userData: string,
  currentRoot: string,
  log: (message: string) => void = (message) => console.info(message),
): Promise<void> {
  const file = path.join(userData, STORAGE_MOVE_JOURNAL);
  let parsed: unknown;
  try {
    parsed = JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    log('[Scribe] An unreadable storage-move journal was retained for review.');
    return;
  }
  if (!isJournal(parsed)) {
    log('[Scribe] An invalid storage-move journal was retained for review.');
    return;
  }
  const journal = parsed;
  const active = path.resolve(currentRoot);
  const source = path.resolve(journal.sourceRoot);
  const destination = path.resolve(journal.destinationRoot);
  log('[Scribe] Found an unfinished storage move; checking its verified staging data.');

  if (samePath(active, destination)) {
    try {
      await verifyExistingLibrary(destination);
    } catch {
      log('[Scribe] The switched library location did not verify; the move record was kept.');
      throw new StorageMoveDestinationError(source, destination);
    }
    if (journal.stagingRoot) {
      await removeStagingMarkerIfMatches(journal.stagingRoot, journal.id);
      await cleanupStaging(journal.stagingRoot, journal.id);
    }
    await fs.rm(file, { force: true });
    return;
  }
  if (!samePath(active, source)) {
    log('[Scribe] Storage-move paths did not match the active library; files were left untouched.');
    return;
  }
  if (journal.stagingRoot) {
    const expected = stagingPath(destination, journal.id);
    if (!samePath(journal.stagingRoot, expected)) {
      log('[Scribe] An unexpected staging path was retained for review.');
      return;
    }
    const removed = await cleanupStaging(expected, journal.id);
    try {
      await fs.access(expected);
      if (!removed) {
        log('[Scribe] An unverified staging folder was retained for review.');
        return;
      }
    } catch {
      // The staging folder is absent or was safely removed.
    }
  }
  await fs.rm(file, { force: true });
}

/**
 * Goes back to the library a storage move left in place: only when the earlier library still
 * verifies, and without deleting anything in either folder. The move record is kept under a
 * new name, so the history stays for review and the next start does not try recovery again.
 */
export async function useEarlierLibrary(userData: string): Promise<string> {
  const file = path.join(userData, STORAGE_MOVE_JOURNAL);
  let parsed: unknown;
  try {
    parsed = JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    throw conflict('There is no storage move to go back from.');
  }
  if (!isJournal(parsed) || parsed.phase !== 'switched') {
    throw conflict('The storage move record cannot be used to go back.');
  }
  const source = path.resolve(parsed.sourceRoot);
  try {
    await verifyExistingLibrary(source);
  } catch {
    throw conflict('The earlier library could not be verified, so Scribe did not switch to it.');
  }
  await writeLibraryLocation(userData, source);
  await fs.rename(file, path.join(userData, `${STORAGE_MOVE_JOURNAL}.undone-${parsed.id}`));
  return source;
}

/**
 * The two calls the blocked start serves, so the app's own dialog can show both folders and act.
 * Everything else keeps refusing, because no library is open.
 */
export function createLibraryRecoveryHandlers(deps: {
  userData: string;
  sourceRoot: string;
  destinationRoot: string;
  restart(): void;
  openFolder(folder: string): Promise<unknown>;
}) {
  return {
    getLibraryRecovery: async () => ({
      newFolder: deps.destinationRoot,
      earlierFolder: deps.sourceRoot,
    }),
    resolveLibraryRecovery: async (request: unknown) => {
      const action = (request as { action?: string }).action;
      if (action === 'switchToEarlier') {
        await useEarlierLibrary(deps.userData);
        deps.restart();
      } else if (action === 'tryAgain') {
        deps.restart();
      } else if (action === 'openEarlierFolder') {
        await deps.openFolder(deps.sourceRoot);
      } else {
        throw conflict('Unknown recovery action.');
      }
    },
  };
}
