// @vitest-environment node
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AppSettings } from '@scrb/contracts';
import { Library, verifyExistingLibrary } from '@scrb/storage';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createStorageLocationHandler,
  isSameWindowsUser,
  looksLikeSyncFolder,
  recoverStorageMoveJournal,
  createLibraryRecoveryHandlers,
  useEarlierLibrary,
  STORAGE_MOVE_JOURNAL,
  StorageMoveDestinationError,
  StorageMoveInterruption,
  type StorageMoveDependencies,
} from './storage-move.ts';

// Windows can hold a just-written file for a moment (scanner, indexer), so removal retries on EBUSY.
const REMOVE = { recursive: true, force: true, maxRetries: 10, retryDelay: 200 } as const;
const roots: string[] = [];
const libraries: Library[] = [];
afterEach(async () => {
  await Promise.all(libraries.splice(0).map((library) => library.close()));
  await Promise.all(roots.splice(0).map((root) => rm(root, REMOVE)));
});

async function fixture(destinationName = 'new library') {
  const temp = await mkdtemp(path.join(await realpath(os.tmpdir()), 'scribe-storage-move-'));
  roots.push(temp);
  const source = path.join(temp, 'old library');
  const destination = path.join(temp, destinationName);
  const userData = path.join(temp, 'user data');
  await mkdir(destination, { recursive: true });
  await mkdir(userData);
  const library = await Library.open({ root: source });
  libraries.push(library);
  const track = path.join(source, 'meetings', 'invented', 'audio', 'meeting');
  await mkdir(track, { recursive: true });
  await writeFile(path.join(track, 'chunk.opus'), 'invented chunk');
  await writeFile(
    path.join(track, 'chunks.json'),
    JSON.stringify({
      schemaVersion: 2,
      origin: 'recorded',
      chunks: [{ file: 'chunk.opus', state: 'complete' }],
      gaps: [],
    }),
  );
  let pointer = source;
  let choose: () => Promise<string | null> = async () => destination;
  let busy: string | null = null;
  const showCopyStarted = vi.fn(async () => undefined);
  const confirm = vi.fn(async () => true);
  const requestRelaunch = vi.fn();
  const resumeAutoDelete = vi.fn();
  const pauseAutoDelete = vi.fn(() => resumeAutoDelete);
  const settings = { storageLocation: source } as unknown as AppSettings;
  const deps: StorageMoveDependencies = {
    sourceRoot: source,
    userData,
    currentSettings: () => settings,
    busyReason: () => busy,
    chooseFolder: () => choose(),
    confirm,
    showCopyStarted,
    isOwnedByCurrentUser: async () => true,
    backupIndex: (file) => library.backupIndexTo(file),
    writeLibraryLocation: async (next) => {
      pointer = next;
    },
    readLibraryLocation: async () => pointer,
    pauseAutoDelete,
    requestRelaunch,
  };
  return {
    temp,
    source,
    destination,
    userData,
    library,
    deps,
    settings,
    showCopyStarted,
    confirm,
    requestRelaunch,
    resumeAutoDelete,
    setChoice: (next: () => Promise<string | null>) => {
      choose = next;
    },
    setBusy: (next: string | null) => {
      busy = next;
    },
    setPointer: (next: string) => {
      pointer = next;
    },
    getPointer: () => pointer,
  };
}

describe('storage location migration handler', () => {
  it('matches Windows folder ownership by SID', () => {
    expect(isSameWindowsUser('S-1-5-21-100', 's-1-5-21-100')).toBe(true);
    expect(isSameWindowsUser('S-1-5-21-100', 'S-1-5-21-101')).toBe(false);
  });

  it('recognizes a known cloud-sync marker in the selected folder’s ancestors', async () => {
    const f = await fixture('synced child');
    await mkdir(path.join(f.temp, '.shortcut-targets-by-id'));
    await expect(looksLikeSyncFolder(f.destination)).resolves.toBe(true);
  });

  it('leaves everything untouched when the folder picker or confirmation is cancelled', async () => {
    const first = await fixture();
    first.setChoice(async () => null);
    const cancelledAtPicker = createStorageLocationHandler(first.deps);
    await expect(cancelledAtPicker()).resolves.toBe(first.settings);
    expect(first.getPointer()).toBe(first.source);
    expect(first.confirm).not.toHaveBeenCalled();
    expect(await readdir(first.destination)).toEqual([]);
    expect(first.resumeAutoDelete).toHaveBeenCalledTimes(1);

    const second = await fixture('another destination');
    second.confirm.mockResolvedValue(false);
    const cancelledAtConfirm = createStorageLocationHandler(second.deps);
    await expect(cancelledAtConfirm()).resolves.toBe(second.settings);
    expect(second.getPointer()).toBe(second.source);
    expect(await readdir(second.destination)).toEqual([]);
    await expect(readFile(path.join(second.userData, STORAGE_MOVE_JOURNAL))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it('copies to a Unicode path, verifies it, switches the pointer, and requests a relaunch', async () => {
    const f = await fixture('OneDrive – Moved library – café');
    const handler = createStorageLocationHandler(f.deps);
    const result = await handler();
    expect(result.storageLocation).toBe(f.destination);
    expect(f.getPointer()).toBe(f.destination);
    expect(f.confirm).toHaveBeenCalledWith({
      sourceRoot: f.source,
      destinationRoot: f.destination,
      existingLibrary: false,
      cloudWarning: true,
    });
    expect(f.showCopyStarted).toHaveBeenCalledTimes(1);
    expect(f.requestRelaunch).toHaveBeenCalledTimes(1);
    expect(f.resumeAutoDelete).not.toHaveBeenCalled();
    await expect(verifyExistingLibrary(f.source)).resolves.toMatchObject({ fileCount: 3 });
    await expect(verifyExistingLibrary(f.destination)).resolves.toMatchObject({ fileCount: 3 });
  });

  it('offers and selects an existing verified Scribe library without copying into it', async () => {
    const f = await fixture('existing Scribe library');
    const existing = await Library.open({ root: f.destination });
    libraries.push(existing);
    f.deps.backupIndex = vi.fn(async () => {
      throw new Error('copy should not run');
    });
    const handler = createStorageLocationHandler(f.deps);
    const result = await handler();
    expect(result.storageLocation).toBe(f.destination);
    expect(f.confirm).toHaveBeenCalledWith({
      sourceRoot: f.source,
      destinationRoot: f.destination,
      existingLibrary: true,
      cloudWarning: false,
    });
    expect(f.deps.backupIndex).not.toHaveBeenCalled();
    expect(f.getPointer()).toBe(f.destination);
  });

  it('rejects a move while busy and rejects a second concurrent request', async () => {
    const busy = await fixture();
    busy.setBusy('a recording is in progress');
    const busyHandler = createStorageLocationHandler(busy.deps);
    await expect(busyHandler()).rejects.toMatchObject({ code: 'conflict' });
    expect(busy.confirm).not.toHaveBeenCalled();

    const concurrent = await fixture('concurrent destination');
    let release: (value: string | null) => void = () => undefined;
    concurrent.setChoice(
      () =>
        new Promise<string | null>((resolve) => {
          release = resolve;
        }),
    );
    const handler = createStorageLocationHandler(concurrent.deps);
    const first = handler();
    await expect(handler()).rejects.toMatchObject({
      code: 'conflict',
      message: 'A storage move is already running.',
    });
    release(null);
    await expect(first).resolves.toBe(concurrent.settings);
  });

  it('keeps the old pointer when verification fails on a corrupt backup', async () => {
    const f = await fixture('corrupt-copy destination');
    f.deps.backupIndex = async (file) => writeFile(file, 'invalid sqlite');
    const handler = createStorageLocationHandler(f.deps);
    await expect(handler()).rejects.toMatchObject({ code: 'conflict' });
    expect(f.getPointer()).toBe(f.source);
    expect(await readdir(f.destination)).toEqual([]);
    await expect(readFile(path.join(f.userData, STORAGE_MOVE_JOURNAL))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    await expect(verifyExistingLibrary(f.source)).resolves.toMatchObject({ fileCount: 3 });
  });

  it('detects a pointer replacement when the atomic write reports a later error', async () => {
    const f = await fixture('pointer-write-reported-error');
    f.deps.writeLibraryLocation = async (next) => {
      f.setPointer(next);
      throw new Error('injected error after atomic replacement');
    };
    const handler = createStorageLocationHandler(f.deps);
    await expect(handler()).resolves.toMatchObject({ storageLocation: f.destination });
    expect(f.getPointer()).toBe(f.destination);
    expect(f.requestRelaunch).toHaveBeenCalledTimes(1);
    await recoverStorageMoveJournal(f.userData, f.destination, vi.fn());
    await expect(verifyExistingLibrary(f.destination)).resolves.toMatchObject({ fileCount: 3 });
  });

  it('keeps the old pointer and verified fallback when the pointer write fails before replacement', async () => {
    const f = await fixture('pointer-write-failed');
    f.deps.writeLibraryLocation = async () => {
      throw new Error('injected pointer write failure');
    };
    const handler = createStorageLocationHandler(f.deps);
    await expect(handler()).rejects.toMatchObject({ code: 'conflict' });
    expect(f.getPointer()).toBe(f.source);
    await expect(verifyExistingLibrary(f.source)).resolves.toMatchObject({ fileCount: 3 });
    await expect(verifyExistingLibrary(f.destination)).resolves.toMatchObject({ fileCount: 3 });
  });

  it.each(['journal-written', 'copy-started', 'verified', 'before-pointer-write'])(
    'recovers a simulated crash at %s with the source pointer active',
    async (at) => {
      const f = await fixture(`crash-${at}`);
      f.deps.onStep = (step) => {
        if (step === at) throw new StorageMoveInterruption(at);
      };
      const handler = createStorageLocationHandler(f.deps);
      await expect(handler()).rejects.toBeInstanceOf(StorageMoveInterruption);
      expect(f.getPointer()).toBe(f.source);
      const log = vi.fn();
      await recoverStorageMoveJournal(f.userData, f.source, log);
      expect(log).toHaveBeenCalled();
      await expect(readFile(path.join(f.userData, STORAGE_MOVE_JOURNAL))).rejects.toMatchObject({
        code: 'ENOENT',
      });
      await expect(verifyExistingLibrary(f.source)).resolves.toMatchObject({ fileCount: 3 });
    },
  );

  it('recovers a crash after the atomic pointer switch onto the verified destination', async () => {
    const f = await fixture('pointer switched');
    f.deps.onStep = (step) => {
      if (step === 'pointer-written') throw new StorageMoveInterruption(step);
    };
    const handler = createStorageLocationHandler(f.deps);
    await expect(handler()).rejects.toBeInstanceOf(StorageMoveInterruption);
    expect(f.getPointer()).toBe(f.destination);
    await recoverStorageMoveJournal(f.userData, f.destination, vi.fn());
    await expect(verifyExistingLibrary(f.destination)).resolves.toMatchObject({ fileCount: 3 });
  });

  it('keeps the journal and blocks opening when the switched destination disappeared', async () => {
    const f = await fixture('vanishing destination');
    f.deps.onStep = (step) => {
      if (step === 'pointer-written') throw new StorageMoveInterruption(step);
    };
    await expect(createStorageLocationHandler(f.deps)()).rejects.toBeInstanceOf(
      StorageMoveInterruption,
    );
    await rm(f.destination, REMOVE);
    await expect(
      recoverStorageMoveJournal(f.userData, f.destination, vi.fn()),
    ).rejects.toMatchObject({ code: 'STORAGE_MOVE_DESTINATION_UNVERIFIED' });
    expect((await readdir(f.userData)).some((name) => name.includes('storage-move'))).toBe(true);
    await expect(readdir(f.destination)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('refuses a picked folder that is a link even though its target is valid', async () => {
    const f = await fixture('link target');
    const linked = path.join(f.temp, 'picked link');
    await symlink(f.destination, linked, 'junction');
    f.setChoice(async () => linked);
    await expect(createStorageLocationHandler(f.deps)()).rejects.toMatchObject({
      code: 'conflict',
    });
    expect(f.confirm).not.toHaveBeenCalled();
    expect(f.getPointer()).toBe(f.source);
  });

  it('marks a move active until it settles, even when it is cancelled', async () => {
    const f = await fixture('active flag');
    const states: boolean[] = [];
    f.deps.setActive = (active) => states.push(active);
    f.confirm.mockResolvedValueOnce(false);
    await createStorageLocationHandler(f.deps)();
    expect(states).toEqual([true, false]);
  });

  it('serves the two recovery calls and keeps the move record after a restart or folder open', async () => {
    const f = await fixture('recovery calls');
    const restart = vi.fn();
    const openFolder = vi.fn(async () => '');
    const handlers = createLibraryRecoveryHandlers({
      userData: f.userData,
      sourceRoot: f.source,
      destinationRoot: f.destination,
      restart,
      openFolder,
    });
    await expect(handlers.getLibraryRecovery()).resolves.toEqual({
      newFolder: f.destination,
      earlierFolder: f.source,
    });
    await handlers.resolveLibraryRecovery({ action: 'openEarlierFolder' });
    expect(openFolder).toHaveBeenCalledWith(f.source);
    await handlers.resolveLibraryRecovery({ action: 'tryAgain' });
    expect(restart).toHaveBeenCalledTimes(1);
    await expect(handlers.resolveLibraryRecovery({ action: 'nope' })).rejects.toMatchObject({
      code: 'conflict',
    });
  });

  it('switches back to the earlier library, deletes nothing, and keeps the move record renamed', async () => {
    const f = await fixture('go back');
    f.deps.onStep = (step) => {
      if (step === 'pointer-written') throw new StorageMoveInterruption(step);
    };
    await expect(createStorageLocationHandler(f.deps)()).rejects.toBeInstanceOf(
      StorageMoveInterruption,
    );
    await rm(f.destination, REMOVE);
    await expect(
      recoverStorageMoveJournal(f.userData, f.destination, vi.fn()),
    ).rejects.toBeInstanceOf(StorageMoveDestinationError);
    await expect(useEarlierLibrary(f.userData)).resolves.toBe(f.source);
    await expect(verifyExistingLibrary(f.source)).resolves.toMatchObject({ fileCount: 3 });
    const names = await readdir(f.userData);
    expect(names.some((name) => name.startsWith('storage-move-journal.json.undone-'))).toBe(true);
    expect(names).not.toContain('storage-move-journal.json');
    await expect(recoverStorageMoveJournal(f.userData, f.source, vi.fn())).resolves.toBeUndefined();
  });

  it('refuses to switch back when the earlier library no longer verifies', async () => {
    const f = await fixture('go back refused');
    f.deps.onStep = (step) => {
      if (step === 'pointer-written') throw new StorageMoveInterruption(step);
    };
    await expect(createStorageLocationHandler(f.deps)()).rejects.toBeInstanceOf(
      StorageMoveInterruption,
    );
    // Windows cannot delete an index that is still open.
    libraries.splice(libraries.indexOf(f.library), 1);
    await f.library.close();
    await rm(f.source, REMOVE);
    await expect(useEarlierLibrary(f.userData)).rejects.toMatchObject({ code: 'conflict' });
    expect((await readdir(f.userData)).includes('storage-move-journal.json')).toBe(true);
  });
});
