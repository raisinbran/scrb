import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  realpath,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { once } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Library } from '../src/library.ts';
import {
  cleanupStaging,
  copyLibraryToStaging,
  inspectLibraryDestination,
  publishStagedLibrary,
  rejectSymlinkPath,
  verifyExistingLibrary,
  verifyLibraryCopy,
} from '../src/library-move.ts';

const roots: string[] = [];
const libraries: Library[] = [];
afterEach(async () => {
  await Promise.all(libraries.splice(0).map((library) => library.close()));
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function fixture() {
  const temp = await mkdtemp(path.join(await realpath(os.tmpdir()), 'scribe-library-move-'));
  roots.push(temp);
  const source = path.join(temp, 'original library');
  const destination = path.join(temp, 'new library');
  await mkdir(destination);
  const library = await Library.open({ root: source });
  libraries.push(library);
  await writeFile(path.join(source, 'models', 'model-to-redownload.bin'), 'skip');
  await writeFile(path.join(source, 'logs', 'move.log'), 'skip');
  await writeFile(path.join(source, 'cache', 'waveform.bin'), 'skip');
  const track = path.join(source, 'meetings', 'invented-meeting', 'audio', 'meeting');
  await mkdir(track, { recursive: true });
  await writeFile(path.join(track, 'chunk-000.opus'), 'invented audio chunk');
  await writeFile(
    path.join(track, 'chunks.json'),
    JSON.stringify({
      schemaVersion: 2,
      origin: 'recorded',
      chunks: [{ file: 'chunk-000.opus', state: 'complete' }],
      gaps: [],
    }),
  );
  return { temp, source, destination, library };
}

const owned = async () => true;
const ampleSpace = async () => 1n << 50n;

describe('library storage move helpers', () => {
  it('copies, backs up, verifies and atomically publishes a small invented library', async () => {
    const { source, destination, library } = await fixture();
    const checked = await inspectLibraryDestination({
      sourceRoot: source,
      destinationRoot: destination,
      isOwnedByCurrentUser: owned,
      freeBytes: ampleSpace,
    });
    expect(checked.kind).toBe('empty');

    const copy = await copyLibraryToStaging({
      sourceRoot: source,
      destinationRoot: destination,
      backupIndex: (file) => library.backupIndexTo(file),
    });
    expect(copy.fileCount).toBe(3);
    expect((await stat(copy.stagingRoot)).dev).toBe((await stat(path.dirname(destination))).dev);
    await expect(verifyLibraryCopy(source, copy.stagingRoot)).resolves.toMatchObject({
      fileCount: 3,
    });
    await publishStagedLibrary(copy);
    await expect(verifyExistingLibrary(destination)).resolves.toMatchObject({ fileCount: 3 });
    await expect(readdir(path.join(destination, 'models'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    expect(await readdir(destination)).not.toContain('.scribe-storage-move-owner.json');
  });

  it('takes pasted meeting notes along', async () => {
    const { source, destination, library } = await fixture();
    const { id } = await library.createMeeting({
      title: 'Invented notes',
      source: 'recorded',
      status: 'ready',
      durationMs: 1,
    });
    await library.saveChatNotes(id, {
      transcriptRevision: 0,
      addedAt: '2026-12-22T10:00:00.000Z',
      skipped: 0,
      items: [],
    });
    const { chatNotes } = library.meetingPaths(id);
    const copy = await copyLibraryToStaging({
      sourceRoot: source,
      destinationRoot: destination,
      backupIndex: (file) => library.backupIndexTo(file),
    });
    expect((await stat(path.join(copy.stagingRoot, path.relative(source, chatNotes)))).size).toBe(
      (await stat(chatNotes)).size,
    );
  });

  it('refuses a destination nested inside or containing the current library', async () => {
    const { source } = await fixture();
    await expect(
      inspectLibraryDestination({
        sourceRoot: source,
        destinationRoot: path.join(source, 'meetings', 'nested'),
        isOwnedByCurrentUser: owned,
        freeBytes: ampleSpace,
      }),
    ).rejects.toMatchObject({ code: 'DESTINATION' });
    await expect(
      inspectLibraryDestination({
        sourceRoot: source,
        destinationRoot: path.dirname(source),
        isOwnedByCurrentUser: owned,
        freeBytes: ampleSpace,
      }),
    ).rejects.toMatchObject({ code: 'DESTINATION' });
  });

  it('refuses foreign files and insufficient space', async () => {
    const { source, destination } = await fixture();
    await writeFile(path.join(destination, 'keep.txt'), 'user file');
    await expect(
      inspectLibraryDestination({
        sourceRoot: source,
        destinationRoot: destination,
        isOwnedByCurrentUser: owned,
        freeBytes: ampleSpace,
      }),
    ).rejects.toMatchObject({ code: 'CONTENTS' });
    await rm(path.join(destination, 'keep.txt'));
    await expect(
      inspectLibraryDestination({
        sourceRoot: source,
        destinationRoot: destination,
        isOwnedByCurrentUser: owned,
        freeBytes: async () => 0n,
      }),
    ).rejects.toMatchObject({ code: 'SPACE' });
    await expect(
      inspectLibraryDestination({
        sourceRoot: source,
        destinationRoot: destination,
        isOwnedByCurrentUser: async () => false,
        freeBytes: ampleSpace,
      }),
    ).rejects.toMatchObject({ code: 'OWNERSHIP' });
  });

  it('detects an existing Scribe library for the separate confirmation path', async () => {
    const { source, temp } = await fixture();
    await expect(verifyExistingLibrary(source)).resolves.toMatchObject({ fileCount: 3 });
    const existing = path.join(temp, 'existing library');
    const existingLibrary = await Library.open({ root: existing });
    libraries.push(existingLibrary);
    await expect(
      inspectLibraryDestination({
        sourceRoot: source,
        destinationRoot: existing,
        isOwnedByCurrentUser: owned,
        freeBytes: async () => 0n,
      }),
    ).resolves.toMatchObject({ kind: 'existing-library', requiredBytes: 0n });
  });

  it('rejects an existing destination whose index is foreign or from a newer Scribe', async () => {
    const { temp } = await fixture();
    for (const [name, prepare] of [
      ['foreign', (db: DatabaseSync) => db.exec('CREATE TABLE notes (id INTEGER)')],
      [
        'newer',
        (db: DatabaseSync) =>
          db.exec('CREATE TABLE meetings (id TEXT); PRAGMA user_version = 9999'),
      ],
      ['empty', () => undefined],
    ] as const) {
      const root = path.join(temp, `${name} library`);
      await mkdir(path.join(root, 'meetings'), { recursive: true });
      const db = new DatabaseSync(path.join(root, 'index.sqlite'));
      prepare(db);
      db.close();
      await expect(verifyExistingLibrary(root)).rejects.toMatchObject({ code: 'VERIFY' });
    }
  });

  it('refuses to publish when the destination became a link during the copy', async () => {
    const { source, destination, temp, library } = await fixture();
    const copy = await copyLibraryToStaging({
      sourceRoot: source,
      destinationRoot: destination,
      backupIndex: (file) => library.backupIndexTo(file),
    });
    await rm(destination, { recursive: true });
    const elsewhere = path.join(temp, 'elsewhere');
    await mkdir(elsewhere);
    await symlink(elsewhere, destination, 'junction');
    await expect(publishStagedLibrary(copy)).rejects.toMatchObject({ code: 'DESTINATION' });
    await expect(rejectSymlinkPath(destination)).rejects.toMatchObject({ code: 'DESTINATION' });
    await cleanupStaging(copy.stagingRoot, copy.id);
  });

  it('rejects a corrupt copied index and preserves the source', async () => {
    const { source, destination, library } = await fixture();
    const copy = await copyLibraryToStaging({
      sourceRoot: source,
      destinationRoot: destination,
      backupIndex: (file) => library.backupIndexTo(file),
    });
    await writeFile(path.join(copy.stagingRoot, 'index.sqlite'), 'not sqlite');
    await expect(verifyLibraryCopy(source, copy.stagingRoot)).rejects.toMatchObject({
      code: 'VERIFY',
    });
    expect(await readFile(path.join(source, 'index.sqlite'))).not.toEqual(
      await readFile(path.join(copy.stagingRoot, 'index.sqlite')),
    );
    await cleanupStaging(copy.stagingRoot, copy.id);
  });

  it('cleans only a staging directory carrying the expected Scribe marker', async () => {
    const { source, destination, library } = await fixture();
    await expect(
      copyLibraryToStaging({
        sourceRoot: source,
        destinationRoot: destination,
        backupIndex: (file) => library.backupIndexTo(file),
        onStep: async (step) => {
          if (step === 'stage-created') throw new Error('injected copy interruption');
        },
      }),
    ).rejects.toThrow('injected copy interruption');
    const staged =
      (await readdir(path.dirname(destination))).find((name) =>
        name.startsWith('.scribe-library-move-'),
      ) ?? '';
    expect(staged).not.toBe('');
    const stagingRoot = path.join(path.dirname(destination), staged);
    const marker = JSON.parse(await readFile(`${stagingRoot}.owner.json`, 'utf8')) as {
      id: string;
    };
    await expect(cleanupStaging(stagingRoot, marker.id)).resolves.toBe(true);
    expect(await readdir(path.dirname(destination))).not.toContain(staged);
  });

  it.skipIf(process.platform !== 'win32')(
    'leaves the source usable when a locked staging file prevents the final directory rename',
    async () => {
      const { source, destination, library } = await fixture();
      const copy = await copyLibraryToStaging({
        sourceRoot: source,
        destinationRoot: destination,
        backupIndex: (file) => library.backupIndexTo(file),
      });
      const lockedFile = path.join(copy.stagingRoot, 'locked.txt');
      await writeFile(lockedFile, 'locked');
      const child = spawn(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          "$s = [System.IO.File]::Open($env:SCRB_LOCK_TARGET, [System.IO.FileMode]::Open, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None); [Console]::Out.WriteLine('LOCKED'); [Console]::Out.Flush(); [Console]::In.ReadLine() | Out-Null; $s.Dispose()",
        ],
        {
          windowsHide: true,
          env: { ...process.env, SCRB_LOCK_TARGET: lockedFile },
          stdio: ['pipe', 'pipe', 'pipe'],
        },
      );
      let output = '';
      const locked = new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(
          () => reject(new Error('Timed out waiting for the lock.')),
          5000,
        );
        child.stdout?.on('data', (chunk: Buffer) => {
          output += chunk.toString('utf8');
          if (output.includes('LOCKED')) {
            clearTimeout(timeout);
            resolve();
          }
        });
        child.once('error', reject);
        child.once('exit', (code) => {
          if (code !== 0 && !output.includes('LOCKED')) {
            clearTimeout(timeout);
            reject(new Error('PowerShell could not lock the staging file.'));
          }
        });
      });
      try {
        await locked;
        await expect(publishStagedLibrary(copy)).rejects.toBeTruthy();
        await expect(readdir(destination)).resolves.toEqual([]);
        await expect(readdir(copy.stagingRoot)).resolves.toContain('locked.txt');
      } finally {
        child.stdin?.write('\n');
        await once(child, 'exit');
      }
      await expect(cleanupStaging(copy.stagingRoot, copy.id)).resolves.toBe(true);
      await expect(verifyExistingLibrary(source)).resolves.toMatchObject({ fileCount: 3 });
    },
  );
});
