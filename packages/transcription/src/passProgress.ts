import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

/** Raise when a stage starts to produce different results from the same inputs. */
const PROGRESS_VERSION = 1;

/** Identifies a file by name, size and time, so audio or a model that changed is noticed. */
export async function fileMark(path: string): Promise<string> {
  const info = await stat(path);
  return `${basename(path)}:${info.size}:${info.mtimeMs}`;
}

/**
 * Results of finished stages of one meeting's pass, kept so an interrupted pass repeats only the
 * stage it was in. Each result carries a key made from its inputs and is ignored when they differ.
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
      await mkdir(join(path, '..'), { recursive: true, mode: 0o700 });
      await writeFile(partial, JSON.stringify({ key, value }), { mode: 0o600 });
      await rename(partial, path);
    } catch {
      await rm(partial, { force: true }).catch(() => undefined);
    }
  }
}

async function readSaved(path: string, key: string): Promise<unknown> {
  try {
    const saved = JSON.parse(await readFile(path, 'utf8')) as { key?: unknown; value?: unknown };
    return saved.key === key ? saved.value : undefined;
  } catch {
    return undefined;
  }
}
