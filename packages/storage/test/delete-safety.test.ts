import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Library } from '../src/library.ts';
import { tempDir } from './helpers.ts';

const fault = vi.hoisted(() => ({ target: '', code: '' }));
vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>();
  return {
    ...actual,
    rm: async (...args: Parameters<typeof actual.rm>) => {
      if (args[0] === fault.target) {
        throw Object.assign(new Error('injected removal failure'), { code: fault.code });
      }
      return actual.rm(...args);
    },
  };
});

const START = Date.parse('2026-01-01T00:00:00.000Z');
const DAY = 86_400_000;

describe('delete safety follow-up (#597)', () => {
  let library: Library | undefined;

  afterEach(async () => {
    fault.target = '';
    fault.code = '';
    await library?.close();
    library = undefined;
  });

  async function open(root: string, now?: () => Date): Promise<Library> {
    library = await Library.open({ root, ...(now ? { now } : {}) });
    return library;
  }

  async function close(): Promise<void> {
    const current = library;
    library = undefined;
    await current?.close();
  }

  async function seed(store: Library, title: string) {
    const { id } = await store.createMeeting({ title, status: 'ready' });
    const files = store.meetingPaths(id);
    const cache = store.meetingCache(id);
    await fs.mkdir(cache, { recursive: true });
    await fs.writeFile(path.join(cache, 'invented.bin'), 'invented cache');
    await fs.writeFile(path.join(files.audioMeeting, 'invented.opus'), 'invented audio');
    return { id, files, cache };
  }

  async function missing(file: string): Promise<void> {
    await expect(fs.access(file)).rejects.toMatchObject({ code: 'ENOENT' });
  }

  it('reconciles an index and cache left after the meeting folder was already removed', async () => {
    const root = await tempDir();
    const store = await open(root);
    const removed = await seed(store, 'Removed');
    const kept = await seed(store, 'Kept');
    const before = await fs.readFile(kept.files.meta);
    await close();

    // Simulate the crash boundary after trash removal but before index/cache cleanup.
    await fs.rm(removed.files.folder, { recursive: true });
    let reopened = await open(root);
    expect(reopened.openReport.removed).toContain(removed.id);
    expect(reopened.listMeetings().map((row) => row.id)).toEqual([kept.id]);
    await missing(removed.cache);
    expect(await fs.readFile(kept.files.meta)).toEqual(before);
    await close();

    reopened = await open(root);
    expect(reopened.openReport.removed).toEqual([]);
    expect(reopened.listMeetings().map((row) => row.id)).toEqual([kept.id]);
  });

  it.each(['recording', 'importing', 'finalPassRunning'] as const)(
    'refuses manual audio and meeting deletion while %s owns the meeting',
    async (status) => {
      const store = await open(await tempDir());
      const meeting = await seed(store, 'Busy');
      await store.updateMeeting(meeting.id, { status });
      const before = await fs.readFile(meeting.files.meta);

      await expect(store.deleteMeeting(meeting.id)).rejects.toMatchObject({
        code: 'ACTIVE_MEETING',
      });
      await expect(store.deleteAudio(meeting.id)).rejects.toMatchObject({
        code: 'ACTIVE_MEETING',
      });
      expect(await fs.readFile(meeting.files.meta)).toEqual(before);
      await expect(fs.access(meeting.cache)).resolves.toBeUndefined();
      await expect(fs.access(meeting.files.audio)).resolves.toBeUndefined();
    },
  );

  it('rechecks writer ownership after a retention candidate was selected', async () => {
    const clock = { now: START };
    const store = await open(await tempDir(), () => new Date(clock.now));
    const old = await seed(store, 'Old');
    clock.now += 31 * DAY;
    const kept = await seed(store, 'Kept');
    store.settings.setAutoDelete({ period: '30d', scope: 'meeting' });

    const run = await store.runAutoDelete(async (id) => {
      expect(id).toBe(old.id);
      // A writer acquired the meeting between eligibility and deletion.
      await fs.writeFile(path.join(old.files.audio, 'writer.lock'), 'invented owner');
    });
    expect(run.results).toMatchObject([{ meetingId: old.id, ok: false }]);
    expect(
      store
        .listMeetings()
        .map((row) => row.id)
        .sort(),
    ).toEqual([old.id, kept.id].sort());
    await expect(fs.access(old.files.audio)).resolves.toBeUndefined();
    await fs.rm(path.join(old.files.audio, 'writer.lock'));
    expect((await store.runAutoDelete()).results).toEqual([
      { meetingId: old.id, ok: true, remaining: [] },
    ]);
    expect(store.listMeetings().map((row) => row.id)).toEqual([kept.id]);
  });

  it.each(['EACCES', 'EBUSY'])(
    'reports %s on audio removal and retries without marking audio deleted early',
    async (code) => {
      const store = await open(await tempDir());
      const old = await seed(store, 'Old');
      const kept = await seed(store, 'Kept');
      const before = await fs.readFile(kept.files.meta);
      fault.target = old.files.audio;
      fault.code = code;

      const failed = await store.deleteAudio(old.id);
      expect(failed.ok).toBe(false);
      expect(failed.remaining).toContain(old.files.audio);
      expect((await store.getMeeting(old.id)).audioDeletedAt).toBeNull();
      expect(await fs.readFile(kept.files.meta)).toEqual(before);

      fault.target = '';
      expect(await store.deleteAudio(old.id)).toMatchObject({ ok: true, remaining: [] });
      await missing(old.files.audio);
      expect((await store.getMeeting(old.id)).audioDeletedAt).not.toBeNull();
      expect(await fs.readFile(kept.files.meta)).toEqual(before);
    },
  );

  it('reports locked trash and finishes the deletion on reopen without deleting a neighbor', async () => {
    const root = await tempDir();
    const store = await open(root);
    const old = await seed(store, 'Old');
    const kept = await seed(store, 'Kept');
    const trash = path.join(root, 'meetings', `.deleting-${old.id}`);
    fault.target = trash;
    fault.code = 'EPERM';

    const failed = await store.deleteMeeting(old.id);
    expect(failed.ok).toBe(false);
    expect(failed.remaining).toContain(trash);
    expect(store.listMeetings().map((row) => row.id)).toEqual([kept.id]);
    await expect(fs.access(trash)).resolves.toBeUndefined();
    fault.target = '';
    await close();

    const reopened = await open(root);
    expect(reopened.openReport.finishedDeletes).toContain(old.id);
    expect(reopened.listMeetings().map((row) => row.id)).toEqual([kept.id]);
    await missing(trash);
    await missing(old.cache);
    await expect(fs.access(kept.files.audio)).resolves.toBeUndefined();
  });

  it('does not resurrect a deleted meeting even if an older index is restored', async () => {
    const root = await tempDir();
    const store = await open(root);
    const old = await seed(store, 'Old');
    const kept = await seed(store, 'Kept');
    const snapshot = path.join(root, 'index.sqlite.upgrade-invented');
    await store.backupIndexTo(snapshot);
    const bytes = await fs.readFile(snapshot);

    expect(await store.deleteMeeting(old.id)).toMatchObject({
      ok: false,
      remaining: [snapshot],
    });
    expect(store.listMeetings().map((row) => row.id)).toEqual([kept.id]);
    await close();
    // Unidentified upgrade copies must require review, not be restored automatically.
    await expect(Library.open({ root })).rejects.toMatchObject({
      code: 'INDEX_RECOVERY_REQUIRED',
    });
    expect(await fs.readFile(snapshot)).toEqual(bytes);

    // Simulate explicit recovery of an old index in this disposable fixture only.
    const retained = path.join(await tempDir(), 'retained.sqlite');
    await fs.rename(snapshot, retained);
    const restored = path.join(root, 'index.sqlite');
    await fs.copyFile(retained, restored);
    const db = new DatabaseSync(restored, { readOnly: true });
    try {
      expect(db.prepare('SELECT id FROM meetings WHERE id = ?').get(old.id)).toBeDefined();
    } finally {
      db.close();
    }
    const reopened = await open(root);
    expect(reopened.openReport.removed).toContain(old.id);
    expect(reopened.listMeetings().map((row) => row.id)).toEqual([kept.id]);
    await missing(old.files.folder);
    expect(await fs.readFile(retained)).toEqual(bytes);
  });
});
