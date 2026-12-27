import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ events: [] as string[], renameErrors: [] as string[] }));
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>();
  return {
    ...fs,
    open: async (path: string, ...rest: [string, number?]) => {
      const handle = await fs.open(path, ...rest);
      const sync = handle.sync.bind(handle);
      handle.sync = async () => {
        const isFolder = (await handle.stat()).isDirectory();
        const size = isFolder ? '' : ` ${(await handle.stat()).size > 0 ? 'full' : 'empty'}`;
        h.events.push(`flush ${basename(path)}${size}`);
        await sync();
      };
      return handle;
    },
    rename: async (from: string, to: string) => {
      const code = h.renameErrors.shift();
      if (code) throw Object.assign(new Error(code), { code });
      h.events.push(`rename ${basename(from)}`);
      await fs.rename(from, to);
    },
  };
});

const { PassProgress } = await import('../src/passProgress.js');

const isText = (value: unknown): value is string => typeof value === 'string';

describe('PassProgress and power loss', () => {
  let root: string;
  let dir: string;
  beforeEach(() => {
    h.events = [];
    h.renameErrors = [];
    root = mkdtempSync(join(tmpdir(), 'scrb-power-loss-'));
    dir = join(root, 'meeting', 'progress');
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const run = async (stage: string) => {
    let ran = false;
    const value = await new PassProgress(dir).stage(
      stage,
      async () => 'inputs',
      isText,
      async () => {
        ran = true;
        return `${stage} result`;
      },
    );
    expect(value).toBe(`${stage} result`);
    return ran;
  };

  it('flushes a result before giving it its name, then the folders that name it', async () => {
    const folders = process.platform === 'win32' ? [] : ['progress', 'meeting', basename(root)];
    expect(await run('one')).toBe(true);
    expect(h.events).toEqual([
      'flush one.json.partial full',
      'rename one.json.partial',
      ...folders.map((name) => `flush ${name}`),
    ]);

    h.events = [];
    expect(await run('two')).toBe(true);
    expect(h.events).toEqual([
      'flush two.json.partial full',
      'rename two.json.partial',
      ...folders.slice(0, 1).map((name) => `flush ${name}`),
    ]);
    expect(await run('one')).toBe(false);
  });

  it('tries again when a virus scanner holds the new file', async () => {
    h.renameErrors = ['EPERM', 'EBUSY'];
    expect(await run('one')).toBe(true);
    expect(await run('one')).toBe(false);
  });

  it('leaves the earlier result and no half-written file when saving fails', async () => {
    await run('one');
    const saved = readFileSync(join(dir, 'one.json'));
    h.renameErrors = ['EIO'];
    expect(await run('two')).toBe(true);
    expect(readdirSync(dir)).toEqual(['one.json']);
    expect(readFileSync(join(dir, 'one.json')).equals(saved)).toBe(true);
  });
});
