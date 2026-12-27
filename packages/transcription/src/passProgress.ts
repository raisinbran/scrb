import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

/** Raise when a stage starts to produce different results from the same inputs. */
const PROGRESS_VERSION = 1;

const RENAME_RETRIES = 5;
const RENAME_RETRY_MS = 50;

/**
 * Identifies a tool or model without reading it, as models are gigabytes. The system moves the
 * change time (`ctime`) on every write or replacement, even when a copy restores the old
 * modification time. A mere move or rename also changes the mark, which only costs a repeated stage.
 */
export async function fileMark(path: string): Promise<string> {
  const info = await stat(path, { bigint: true });
  return [resolve(path), info.size, info.mtimeNs, info.ctimeNs].join(':');
}

/** Identifies audio by its bytes, as sync tools and library moves touch the times of the same audio. */
export async function contentMark(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const part of createReadStream(path)) hash.update(part as Buffer);
  return hash.digest('hex');
}

/**
 * Results of finished stages of one meeting's pass, kept so an interrupted pass repeats only the
 * stage it was in. Each result carries a key made from its inputs and is ignored when they differ,
 * and a checksum, so a damaged file is ignored even when it still reads as JSON.
 * Saving and reading are best effort: a problem costs repeated work, never the pass.
 */
export class PassProgress {
  constructor(private readonly dir: string | undefined) {}

  /**
   * The saved result of `stage`, or the result of `run`, which is then saved. `inputs` lists all
   * that decides the result; when it rejects, nothing is reused or saved.
   */
  async stage<T>(
    stage: string,
    inputs: () => Promise<unknown>,
    valid: (value: unknown) => value is T,
    run: () => Promise<T>,
  ): Promise<T> {
    if (this.dir === undefined) return run();
    const key = await inputs().then(
      (value) =>
        createHash('sha256')
          .update(JSON.stringify([PROGRESS_VERSION, stage, value]))
          .digest('hex'),
      () => undefined,
    );
    if (key === undefined) return run();
    const path = join(this.dir, `${stage}.json`);
    const saved = await readSaved(path, key);
    if (valid(saved)) return saved;
    const result = await run();
    await this.save(path, key, result);
    return result;
  }

  private async save(path: string, key: string, value: unknown): Promise<void> {
    const partial = `${path}.partial`;
    try {
      const dir = dirname(path);
      const created = await mkdir(dir, { recursive: true, mode: 0o700 });
      const file = await open(partial, 'w', 0o600);
      try {
        await file.writeFile(JSON.stringify({ key, sum: checksum(key, value), value }));
        // A rename can reach the disk before the bytes it names, leaving an empty file.
        await file.sync();
      } finally {
        await file.close();
      }
      await renameWithRetry(partial, path);
      await syncFolders(dir, created);
    } catch {
      await rm(partial, { force: true }).catch(() => undefined);
    }
  }
}

/** Windows virus scanners briefly hold new files open, which fails the rename. */
async function renameWithRetry(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await rename(from, to);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt > RENAME_RETRIES || !['EPERM', 'EBUSY', 'EACCES'].includes(code ?? ''))
        throw error;
      await new Promise((done) => setTimeout(done, RENAME_RETRY_MS * attempt));
    }
  }
}

/**
 * Makes a rename in `dir` survive power loss, and `dir` itself when `created` is the topmost folder
 * just made for it. Windows cannot flush folders, so a power cut there may still undo the newest
 * renames; those stages are then repeated.
 */
async function syncFolders(dir: string, created: string | undefined): Promise<void> {
  if (process.platform === 'win32') return;
  const top = created === undefined ? dir : dirname(created);
  for (let folder = dir; ; folder = dirname(folder)) {
    const handle = await open(folder, 'r');
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (folder === top || folder === dirname(folder)) return;
  }
}

const checksum = (key: string, value: unknown): string =>
  createHash('sha256').update(key).update(JSON.stringify(value)).digest('hex');

async function readSaved(path: string, key: string): Promise<unknown> {
  try {
    const saved = JSON.parse(await readFile(path, 'utf8')) as {
      key?: unknown;
      sum?: unknown;
      value?: unknown;
    };
    if (saved.key !== key || saved.sum !== checksum(key, saved.value)) return undefined;
    return saved.value;
  } catch {
    return undefined;
  }
}
