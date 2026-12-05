import { randomUUID } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { verifyReadOnlyIndex } from './db/database.ts';

const SKIPPED_ROOTS = new Set(['models', 'logs', 'cache']);
const INDEX_SIDECARS = new Set(['index.sqlite-journal', 'index.sqlite-wal', 'index.sqlite-shm']);
const OWNER_MARKER_SUFFIX = '.owner.json';

export type LibraryDestinationKind = 'empty' | 'existing-library';

export class LibraryMoveError extends Error {
  readonly code: 'DESTINATION' | 'OWNERSHIP' | 'SPACE' | 'CONTENTS' | 'COPY' | 'VERIFY';

  constructor(
    code: 'DESTINATION' | 'OWNERSHIP' | 'SPACE' | 'CONTENTS' | 'COPY' | 'VERIFY',
    message: string,
  ) {
    super(message);
    this.code = code;
    this.name = 'LibraryMoveError';
  }
}

export interface DestinationCheckOptions {
  sourceRoot: string;
  destinationRoot: string;
  isOwnedByCurrentUser: (directory: string) => Promise<boolean>;
  freeBytes?: (directory: string) => Promise<bigint>;
}

export interface DestinationCheck {
  sourceRoot: string;
  destinationRoot: string;
  kind: LibraryDestinationKind;
  requiredBytes: bigint;
}

function within(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return (
    relative === '' ||
    (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))
  );
}

export async function rejectSymlinkPath(directory: string): Promise<void> {
  const resolved = path.resolve(directory);
  const parsed = path.parse(resolved);
  let current = parsed.root;
  for (const part of resolved.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    const info = await fs.lstat(current);
    if (info.isSymbolicLink()) {
      throw new LibraryMoveError(
        'DESTINATION',
        'Choose a folder without a symbolic link or junction.',
      );
    }
  }
}

async function resolveThroughExistingParent(directory: string): Promise<string> {
  let probe = path.resolve(directory);
  const missing: string[] = [];
  while (true) {
    try {
      await fs.lstat(probe);
      await rejectSymlinkPath(probe);
      const resolvedParent = await fs.realpath(probe);
      return path.resolve(resolvedParent, ...missing.reverse());
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error;
      const parent = path.dirname(probe);
      if (parent === probe) throw error;
      missing.push(path.basename(probe));
      probe = parent;
    }
  }
}

async function copyFiles(root: string): Promise<Array<{ relative: string; size: bigint }>> {
  const result: Array<{ relative: string; size: bigint }> = [];
  const visit = async (directory: string, relative: string, rootLevel: boolean): Promise<void> => {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      if (rootLevel && SKIPPED_ROOTS.has(entry.name.toLowerCase())) continue;
      if (rootLevel && INDEX_SIDECARS.has(entry.name.toLowerCase())) {
        throw new LibraryMoveError(
          'CONTENTS',
          'The library index has an unfinished SQLite transaction.',
        );
      }
      const absolute = path.join(directory, entry.name);
      const childRelative = path.join(relative, entry.name);
      if (entry.isSymbolicLink()) {
        throw new LibraryMoveError(
          'CONTENTS',
          'The library contains a linked file that cannot be moved safely.',
        );
      }
      if (entry.isDirectory()) {
        await visit(absolute, childRelative, false);
        continue;
      }
      if (!entry.isFile()) {
        throw new LibraryMoveError(
          'CONTENTS',
          'The library contains a file type that cannot be moved safely.',
        );
      }
      const info = await fs.stat(absolute, { bigint: true });
      result.push({ relative: childRelative, size: info.size });
    }
  };
  await visit(root, '', true);
  return result.sort((a, b) => a.relative.localeCompare(b.relative));
}

async function availableBytes(directory: string): Promise<bigint> {
  const info = await fs.statfs(directory, { bigint: true });
  return info.bavail * info.bsize;
}

export async function inspectLibraryDestination(
  options: DestinationCheckOptions,
): Promise<DestinationCheck> {
  const sourceRoot = await fs.realpath(options.sourceRoot);
  const destinationRoot = await resolveThroughExistingParent(options.destinationRoot);
  if (within(sourceRoot, destinationRoot) || within(destinationRoot, sourceRoot)) {
    throw new LibraryMoveError('DESTINATION', 'Choose a folder outside the current library.');
  }
  const destinationStat = await fs.stat(destinationRoot).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  });
  if (destinationStat && !destinationStat.isDirectory()) {
    throw new LibraryMoveError('DESTINATION', 'Choose a folder.');
  }
  const ownershipPath = destinationStat ? destinationRoot : path.dirname(destinationRoot);
  if (!(await options.isOwnedByCurrentUser(ownershipPath))) {
    throw new LibraryMoveError('OWNERSHIP', 'Choose a folder owned by your current account.');
  }
  await fs.access(ownershipPath, 2).catch(() => {
    throw new LibraryMoveError('DESTINATION', 'Scribe cannot write to that folder.');
  });

  const entries = destinationStat ? await fs.readdir(destinationRoot) : [];
  const hasIndex = entries.includes('index.sqlite');
  const hasMeetings = entries.includes('meetings');
  let kind: LibraryDestinationKind = 'empty';
  if (entries.length > 0) {
    if (!hasIndex || !hasMeetings) {
      throw new LibraryMoveError(
        'CONTENTS',
        'The destination folder already contains other files.',
      );
    }
    const [indexStat, meetingsStat] = await Promise.all([
      fs.stat(path.join(destinationRoot, 'index.sqlite')),
      fs.stat(path.join(destinationRoot, 'meetings')),
    ]);
    if (!indexStat.isFile() || !meetingsStat.isDirectory()) {
      throw new LibraryMoveError('CONTENTS', 'The destination is not a Scribe library.');
    }
    kind = 'existing-library';
  }

  if (kind === 'existing-library') {
    return { sourceRoot, destinationRoot, kind, requiredBytes: 0n };
  }

  const files = await copyFiles(sourceRoot);
  const bytes = files.reduce((sum, file) => sum + file.size, 0n);
  const requiredBytes = bytes + (bytes + 9n) / 10n;
  const freeBytes = await (options.freeBytes ?? availableBytes)(ownershipPath);
  if (freeBytes < requiredBytes) {
    throw new LibraryMoveError('SPACE', 'There is not enough free space to move this library.');
  }
  return { sourceRoot, destinationRoot, kind, requiredBytes };
}

export interface StagedLibraryCopy {
  id: string;
  sourceRoot: string;
  destinationRoot: string;
  stagingRoot: string;
  fileCount: number;
  bytes: bigint;
}

export interface CopyLibraryOptions {
  sourceRoot: string;
  destinationRoot: string;
  id?: string;
  backupIndex: (destination: string) => Promise<void>;
  onStep?: (
    step: 'stage-created' | 'copy-started' | 'copy-complete' | 'verified',
  ) => void | Promise<void>;
  preserveStagingOnError?: (error: unknown) => boolean;
}

export async function copyLibraryToStaging(
  options: CopyLibraryOptions,
): Promise<StagedLibraryCopy> {
  const id = options.id ?? randomUUID();
  const sourceRoot = await fs.realpath(options.sourceRoot);
  const destinationRoot = path.resolve(options.destinationRoot);
  const parent = path.dirname(destinationRoot);
  const stagingRoot = path.join(parent, `.scribe-library-move-${id}`);
  await fs.mkdir(stagingRoot, {
    recursive: false,
    mode: process.platform === 'win32' ? undefined : 0o700,
  });
  await fs.writeFile(`${stagingRoot}${OWNER_MARKER_SUFFIX}`, JSON.stringify({ id }), {
    flag: 'wx',
    mode: process.platform === 'win32' ? undefined : 0o600,
  });
  await options.onStep?.('stage-created');
  await options.onStep?.('copy-started');

  try {
    const sourceEntries = await fs.readdir(sourceRoot, { withFileTypes: true });
    for (const entry of sourceEntries) {
      if (SKIPPED_ROOTS.has(entry.name.toLowerCase())) continue;
      if (INDEX_SIDECARS.has(entry.name.toLowerCase())) {
        throw new LibraryMoveError(
          'CONTENTS',
          'The library index has an unfinished SQLite transaction.',
        );
      }
      if (entry.name === 'index.sqlite') {
        await options.backupIndex(path.join(stagingRoot, entry.name));
        await syncFile(path.join(stagingRoot, entry.name));
      } else {
        await copyEntry(path.join(sourceRoot, entry.name), path.join(stagingRoot, entry.name));
      }
    }
    await syncDirectory(stagingRoot);
    await options.onStep?.('copy-complete');
    const { fileCount, bytes } = await verifyLibraryCopy(sourceRoot, stagingRoot);
    await options.onStep?.('verified');
    return { id, sourceRoot, destinationRoot, stagingRoot, fileCount, bytes };
  } catch (error) {
    if (options.preserveStagingOnError?.(error)) throw error;
    await cleanupStaging(stagingRoot, id).catch(() => undefined);
    throw error;
  }
}

async function copyEntry(source: string, destination: string): Promise<void> {
  const info = await fs.lstat(source);
  if (info.isSymbolicLink()) {
    throw new LibraryMoveError(
      'CONTENTS',
      'The library contains a linked file that cannot be moved safely.',
    );
  }
  if (info.isDirectory()) {
    await fs.mkdir(destination, {
      mode: process.platform === 'win32' ? undefined : info.mode & 0o777,
    });
    for (const entry of await fs.readdir(source)) {
      await copyEntry(path.join(source, entry), path.join(destination, entry));
    }
    await syncDirectory(destination);
    return;
  }
  if (!info.isFile()) {
    throw new LibraryMoveError(
      'CONTENTS',
      'The library contains a file type that cannot be moved safely.',
    );
  }
  await fs.copyFile(source, destination, fsConstants.COPYFILE_EXCL);
  if (process.platform !== 'win32') await fs.chmod(destination, info.mode & 0o777);
  await syncFile(destination);
}

export async function verifyLibraryCopy(
  sourceRoot: string,
  copyRoot: string,
): Promise<{ fileCount: number; bytes: bigint }> {
  let sourceFiles: Array<{ relative: string; size: bigint }>;
  let copyFiles: Array<{ relative: string; size: bigint }>;
  try {
    [sourceFiles, copyFiles] = await Promise.all([
      copyFilesFrom(sourceRoot),
      copyFilesFrom(copyRoot),
    ]);
    if (JSON.stringify(serializeFiles(sourceFiles)) !== JSON.stringify(serializeFiles(copyFiles))) {
      throw new LibraryMoveError('VERIFY', 'The copied library does not match the original files.');
    }
    verifyReadOnlyIndex(path.join(copyRoot, 'index.sqlite'));
    await verifyAudioChunks(path.join(copyRoot, 'meetings'));
  } catch (error) {
    if (error instanceof LibraryMoveError) throw error;
    throw new LibraryMoveError('VERIFY', 'The copied library could not be verified.');
  }
  return {
    fileCount: copyFiles.length,
    bytes: copyFiles.reduce((sum, file) => sum + file.size, 0n),
  };
}

async function copyFilesFrom(root: string): Promise<Array<{ relative: string; size: bigint }>> {
  const files = await copyFiles(root);
  return files;
}

function serializeFiles(files: Array<{ relative: string; size: bigint }>): string[] {
  return files.map(({ relative, size }) => `${relative}\0${size}`).sort();
}

async function verifyAudioChunks(meetingsRoot: string): Promise<void> {
  const visit = async (directory: string): Promise<void> => {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await visit(file);
        continue;
      }
      if (!entry.isFile() || entry.name !== 'chunks.json') continue;
      const parsed = JSON.parse(await fs.readFile(file, 'utf8')) as { chunks?: unknown };
      if (!Array.isArray(parsed.chunks)) throw new Error('Invalid audio manifest.');
      for (const value of parsed.chunks) {
        if (!value || typeof value !== 'object') throw new Error('Invalid audio chunk entry.');
        const chunk = value as { file?: unknown; state?: unknown };
        if (chunk.state !== 'complete' && chunk.state !== 'recovered') continue;
        if (typeof chunk.file !== 'string' || path.basename(chunk.file) !== chunk.file) {
          throw new Error('Unsafe audio chunk name.');
        }
        const chunkPath = path.join(path.dirname(file), chunk.file);
        const info = await fs.stat(chunkPath);
        if (!info.isFile()) throw new Error('Audio chunk is missing.');
      }
    }
  };
  try {
    await visit(meetingsRoot);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new LibraryMoveError(
        'VERIFY',
        'An audio manifest or chunk is missing from the copied library.',
      );
    }
    if (error instanceof LibraryMoveError) throw error;
    throw new LibraryMoveError('VERIFY', 'The copied audio manifests could not be verified.');
  }
}

export async function verifyExistingLibrary(
  root: string,
): Promise<{ fileCount: number; bytes: bigint }> {
  try {
    const info = await fs.stat(root);
    if (!info.isDirectory()) throw new Error('not directory');
    const entries = await fs.readdir(root);
    if (!entries.includes('index.sqlite') || !entries.includes('meetings'))
      throw new Error('not library');
    verifyReadOnlyIndex(path.join(root, 'index.sqlite'));
    await verifyAudioChunks(path.join(root, 'meetings'));
    const files = await copyFiles(root);
    return { fileCount: files.length, bytes: files.reduce((sum, file) => sum + file.size, 0n) };
  } catch {
    throw new LibraryMoveError('VERIFY', 'The existing Scribe library could not be verified.');
  }
}

export async function publishStagedLibrary(copy: StagedLibraryCopy): Promise<void> {
  const marker = `${copy.stagingRoot}${OWNER_MARKER_SUFFIX}`;
  let targetRemoved = false;
  try {
    // The destination was checked before a long copy; links may have appeared since.
    await rejectSymlinkPath(path.dirname(copy.destinationRoot));
    const targetInfo = await fs.lstat(copy.destinationRoot).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    });
    if (targetInfo) {
      if (targetInfo.isSymbolicLink()) {
        throw new LibraryMoveError(
          'DESTINATION',
          'Choose a folder without a symbolic link or junction.',
        );
      }
      const entries = await fs.readdir(copy.destinationRoot);
      if (entries.length !== 0) {
        throw new LibraryMoveError(
          'DESTINATION',
          'The destination changed while the library was being copied.',
        );
      }
      await fs.rmdir(copy.destinationRoot);
      targetRemoved = true;
    }
    await fs.rename(copy.stagingRoot, copy.destinationRoot);
  } catch (error) {
    if (targetRemoved)
      await fs.mkdir(copy.destinationRoot, { recursive: true }).catch(() => undefined);
    throw error;
  }
  await syncDirectory(path.dirname(copy.destinationRoot));
  await fs.rm(marker, { force: true }).catch(() => undefined);
}

async function syncDirectory(directory: string): Promise<void> {
  if (process.platform === 'win32') return;
  const handle = await fs.open(directory, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export async function cleanupStaging(stagingRoot: string, expectedId: string): Promise<boolean> {
  const markerPath = `${stagingRoot}${OWNER_MARKER_SUFFIX}`;
  try {
    const marker = JSON.parse(await fs.readFile(markerPath, 'utf8')) as {
      id?: unknown;
    };
    if (
      marker.id !== expectedId ||
      !path.basename(stagingRoot).startsWith('.scribe-library-move-')
    ) {
      return false;
    }
    const info = await fs.lstat(stagingRoot).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    });
    if (!info) {
      await fs.rm(markerPath, { force: true });
      return true;
    }
    if (!info.isDirectory() || info.isSymbolicLink()) return false;
    await fs.rm(stagingRoot, { recursive: true, force: true });
    await fs.rm(markerPath, { force: true });
    return true;
  } catch {
    return false;
  }
}

export async function removeStagingMarkerIfMatches(
  stagingRoot: string,
  expectedId: string,
): Promise<boolean> {
  try {
    const markerPath = `${stagingRoot}${OWNER_MARKER_SUFFIX}`;
    const marker = JSON.parse(await fs.readFile(markerPath, 'utf8')) as { id?: unknown };
    if (marker.id !== expectedId) return false;
    await fs.rm(markerPath);
    return true;
  } catch {
    return false;
  }
}

async function syncFile(file: string): Promise<void> {
  const handle = await fs.open(file, 'r+');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}
