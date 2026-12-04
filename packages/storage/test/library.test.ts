import { chmod, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { activeSpeakers, resolveDisplay } from '../src/corrections.ts';
import { MeetingNotFoundError, StaleRevisionError } from '../src/errors.ts';
import type { TranscriptFile } from '../src/formats/transcript.ts';
import {
  assessRootPrivacy,
  Library,
  readLibraryLocation,
  writeLibraryLocation,
  type RootPrivacyProbes,
} from '../src/library.ts';
import { Logger } from '../src/logs.ts';
import { foldText } from '../src/search.ts';
import { segment, speaker, tempDir, words } from './helpers.ts';

const shown = (t: TranscriptFile): string =>
  resolveDisplay(t)
    .flatMap((s) => s.tokens.map((token) => token.text))
    .join(' ');

async function seeded(
  library: Library,
  title = 'Sync',
  text = 'we should ask jon smith about the budget before friday',
  date = '2026-10-28',
): Promise<{ id: string; ids: string[] }> {
  const { id } = await library.createMeeting({ title, date });
  const list = words(text, 0);
  await library.appendSegments(id, [segment('s1', 'a', list)], [speaker('a')]);
  return { id, ids: list.map((word) => word.id) };
}

// chmod cannot make a folder read-only on Windows; those failure paths are checked on the Mac.
const itPosix = it.skipIf(process.platform === 'win32');
// Root ignores directory permission bits, so a read-only folder does not make deletes fail.
const itPermissions = it.skipIf(process.platform === 'win32' || process.getuid?.() === 0);

describe('private library storage', () => {
  itPosix('creates a new library root with private permissions', async () => {
    const parent = await tempDir();
    const root = path.join(parent, 'new-library');
    const library = await Library.open({ root });
    expect((await stat(root)).mode & 0o777).toBe(0o700);
    expect(library.rootMayBeShared).toBe(false);
    await library.close();
  });

  itPosix('privatizes app-managed paths while preserving an existing chosen root', async () => {
    const root = await tempDir();
    await chmod(root, 0o755);
    const library = await Library.open({ root });
    const meeting = await library.createMeeting({ title: 'Invented permission probe' });
    const paths = library.meetingPaths(meeting.id);
    const directories = [
      path.join(root, 'meetings'),
      path.join(root, 'models'),
      path.join(root, 'logs'),
      path.join(root, 'cache'),
      paths.folder,
      paths.audio,
      paths.audioMicrophone,
      paths.audioMeeting,
      paths.exports,
    ];
    for (const dir of directories) expect((await stat(dir)).mode & 0o777, dir).toBe(0o700);
    for (const file of [paths.meta, path.join(root, 'index.sqlite')])
      expect((await stat(file)).mode & 0o777, file).toBe(0o600);
    expect((await stat(root)).mode & 0o777).toBe(0o755);
    expect(library.rootMayBeShared).toBe(true);
    await library.close();
    const [logName] = await readdir(path.join(root, 'logs'));
    expect(logName).toBeDefined();
    expect((await stat(path.join(root, 'logs', logName as string))).mode & 0o777).toBe(0o600);
  });
});

describe('Windows library root privacy', () => {
  const probes = (overrides: Partial<RootPrivacyProbes> = {}): RootPrivacyProbes => ({
    platform: 'win32',
    isMappedNetworkDrive: async () => false,
    realpath: async (root) => root,
    effectiveAccessIsPrivate: async () => true,
    ...overrides,
  });

  it('marks a mapped drive letter as potentially shared', async () => {
    const result = await assessRootPrivacy(
      'R:\\Shared\\Library',
      true,
      probes({ isMappedNetworkDrive: async () => true }),
    );

    expect(result).toMatchObject({ mayBeShared: true, mappedNetworkDrive: true });
  });

  it('marks a root redirected through a junction or reparse point as potentially shared', async () => {
    const result = await assessRootPrivacy(
      'C:\\Users\\owner\\Library',
      true,
      probes({ realpath: async () => 'D:\\Shared\\Library' }),
    );

    expect(result).toMatchObject({ mayBeShared: true, redirected: true });
  });

  it('warns when Windows effective access cannot be verified', async () => {
    const result = await assessRootPrivacy(
      'C:\\Users\\owner\\Library',
      false,
      probes({ effectiveAccessIsPrivate: async () => null }),
    );

    expect(result).toMatchObject({ mayBeShared: true, windowsAccessVerified: false });
  });

  it('allows an explicitly verified private local root', async () => {
    const result = await assessRootPrivacy('C:\\Users\\owner\\Library', true, probes());

    expect(result).toMatchObject({
      mayBeShared: false,
      mappedNetworkDrive: false,
      redirected: false,
      windowsAccessVerified: true,
    });
  });
});

describe('crash during save', () => {
  it.each(['temp-created', 'temp-partly-written', 'temp-synced'] as const)(
    'a crash at %s keeps the last saved transcript with its corrections',
    async (step) => {
      const root = await tempDir();
      const library = await Library.open({ root });
      const { id, ids } = await seeded(library);
      const saved = await library.applyCorrection(id, {
        wordIds: ids.slice(3, 5),
        replacement: 'John Smythe',
      });

      const crash = (at: string): void => {
        if (at === step) throw new Error('simulated crash');
      };
      const doomed = { ...saved, speakers: [] };
      await expect(
        library.saveTranscript(id, doomed, saved.revision, { onStep: crash }),
      ).rejects.toThrow('simulated crash');
      await library.close();

      const reopened = await Library.open({ root });
      const read = await reopened.readTranscript(id);
      expect(shown(read)).toContain('John Smythe');
      expect(read.speakers).toHaveLength(1);
      const names = await readdir(reopened.meetingPaths(id).folder);
      expect(names.filter((name) => name.includes('.tmp-'))).toEqual([]);
      await reopened.close();
    },
  );
});

describe('corrections through the library', () => {
  it('survive restarts and a final pass, 100%', async () => {
    const root = await tempDir();
    let library = await Library.open({ root });
    const { id, ids } = await seeded(library);
    await library.applyCorrection(id, { wordIds: ids.slice(3, 5), replacement: 'John Smythe' });
    await library.close();

    library = await Library.open({ root });
    const final = await library.applyFinalPass(id, {
      segments: [
        segment('f', 'F', words('we should ask john smit about the budget', 100, 'f'), 'final'),
      ],
      speakers: [speaker('F')],
    });
    await library.close();

    library = await Library.open({ root });
    const read = await library.readTranscript(id);
    expect(read).toEqual(final);
    expect(shown(read)).toBe('we should ask John Smythe about the budget');
    await library.close();
  });

  it('keeps undo of a cross-segment correction through final pass and reopening', async () => {
    const root = await tempDir();
    let library = await Library.open({ root });
    const meeting = await library.createMeeting({ title: 'Synthetic two segments' });
    const a = words('ask jon', 0);
    const b = words('smith today', 1000);
    await library.appendSegments(
      meeting.id,
      [segment('one', 'a', a), segment('two', 'a', b)],
      [speaker('a')],
    );
    await library.applyCorrection(meeting.id, {
      wordIds: [a[1]!.id, b[0]!.id],
      replacement: 'John Smythe',
    });
    await library.applyFinalPass(meeting.id, {
      segments: [segment('final', 'a', words('ask john smit today', 0, 'f'), 'final')],
      speakers: [speaker('a')],
    });
    await library.close();

    library = await Library.open({ root });
    expect(shown(await library.readTranscript(meeting.id))).toContain('John Smythe');
    await library.undo(meeting.id);
    expect(shown(await library.readTranscript(meeting.id))).not.toContain('John Smythe');
    await library.redo(meeting.id);
    expect(shown(await library.readTranscript(meeting.id))).toContain('John Smythe');
    await library.close();
  });

  it('a correction made while the final pass runs is kept', async () => {
    const library = await Library.open({ root: await tempDir() });
    const { id, ids } = await seeded(library);
    const edit = library.applyCorrection(id, { wordIds: ids.slice(0, 1), replacement: 'We' });
    const final = library.applyFinalPass(id, {
      segments: [segment('f', 'F', words('we should ask john', 0, 'f'), 'final')],
      speakers: [speaker('F')],
    });
    const [, result] = await Promise.all([edit, final]);
    expect(shown(result)).toBe('We should ask john');
    await library.close();
  });

  it('refuses a whole-file save from a stale copy', async () => {
    const library = await Library.open({ root: await tempDir() });
    const { id, ids } = await seeded(library);
    const stale = await library.readTranscript(id);
    await library.applyCorrection(id, { wordIds: ids.slice(0, 1), replacement: 'We' });
    await expect(library.saveTranscript(id, stale, stale.revision)).rejects.toBeInstanceOf(
      StaleRevisionError,
    );
    expect((await library.readTranscript(id)).corrections).toHaveLength(1);
    await library.close();
  });

  it('Remember correction feeds the vocabulary and follows undo and redo', async () => {
    const library = await Library.open({ root: await tempDir() });
    const { id, ids } = await seeded(library);
    await library.applyCorrection(id, {
      wordIds: ids.slice(3, 5),
      replacement: 'John Smythe',
      remember: true,
    });
    const [term] = library.vocabulary.list();
    expect(term).toMatchObject({ term: 'John Smythe', misheard: ['jon smith'] });
    expect(await library.vocabularyContext(term!.contexts[0]!, 2)).toEqual({
      before: 'should ask',
      after: 'about the',
    });

    await library.undo(id);
    expect(library.vocabulary.list()).toEqual([]);
    await library.redo(id);
    expect(library.vocabulary.list()).toHaveLength(1);
    await library.close();
  });
});

describe('vocabulary crash repair', () => {
  it('keeps no readable copy of a deleted term', async () => {
    const library = await Library.open({ root: await tempDir() });
    const term = library.vocabulary.remember({ term: 'Secret Project' });
    library.vocabulary.delete(term.id);
    expect(JSON.stringify(library.settings.all()).toLowerCase()).not.toContain('secret');
    await library.close();
  });

  it('reconciles a missing link once and respects a deleted term', async () => {
    const root = await tempDir();
    let library = await Library.open({ root });
    const { id, ids } = await seeded(library);
    await library.applyCorrection(id, {
      wordIds: ids.slice(3, 5),
      replacement: 'John Smythe',
      remember: true,
    });
    const original = library.vocabulary.list()[0]!;
    library.vocabulary.forgetCorrection(original.contexts[0]!.correctionId, 'jon smith');
    library.settings.set(`vocabulary.pending.${id}`, true);
    await library.close();
    library = await Library.open({ root });
    expect(library.vocabulary.list()).toHaveLength(1);
    const remembered = library.vocabulary.list()[0]!;
    library.vocabulary.delete(remembered.id);
    library.settings.set(`vocabulary.pending.${id}`, true);
    await library.close();
    library = await Library.open({ root });
    expect(library.vocabulary.list()).toEqual([]);
    await library.close();
  });

  it('leaves a deliberately disabled term disabled during reconciliation', async () => {
    const root = await tempDir();
    let library = await Library.open({ root });
    const { id, ids } = await seeded(library);
    await library.applyCorrection(id, {
      wordIds: ids.slice(3, 5),
      replacement: 'John Smythe',
      remember: true,
    });
    const term = library.vocabulary.list()[0]!;
    library.vocabulary.update(term.id, { enabled: false });
    library.settings.set(`vocabulary.pending.${id}`, true);
    await library.close();
    library = await Library.open({ root });
    expect(library.vocabulary.list()[0]?.enabled).toBe(false);
    await library.close();
  });
});

describe('index stays secondary', () => {
  it('never writes transcript text into the index', async () => {
    const root = await tempDir();
    const library = await Library.open({ root });
    const { id, ids } = await seeded(library, 'Sync', 'zebrafish quartermaster tangerine');
    await library.applyCorrection(id, {
      wordIds: ids.slice(0, 1),
      replacement: 'kiwi',
      remember: true,
    });
    await library.close();
    const bytes = await readFile(path.join(root, 'index.sqlite'), 'latin1');
    expect(bytes).not.toContain('quartermaster');
    expect(bytes).not.toContain('tangerine');
  });

  it('rebuilds a lost index from the folders', async () => {
    const root = await tempDir();
    let library = await Library.open({ root });
    const { id } = await seeded(library, 'Keep me');
    await library.close();
    await rm(path.join(root, 'index.sqlite'));

    library = await Library.open({ root });
    expect(library.openReport.added).toEqual([id]);
    expect(library.listMeetings()[0]).toMatchObject({ id, title: 'Keep me' });
    await library.close();
  });

  it('repairs disagreements and keeps what it cannot read', async () => {
    const root = await tempDir();
    let library = await Library.open({ root });
    const { id } = await seeded(library, 'One');
    const { id: gone } = await seeded(library, 'Two');
    const meetingFile = library.meetingPaths(id).meta;
    const goneFolder = library.meetingPaths(gone).folder;
    await library.close();

    const meta = JSON.parse(await readFile(meetingFile, 'utf8')) as Record<string, unknown>;
    await writeFile(meetingFile, JSON.stringify({ ...meta, title: 'Edited on disk' }));
    await rm(goneFolder, { recursive: true });
    const stray = path.join(root, 'meetings', 'someone elses folder');
    await mkdir(path.join(stray, 'audio'), { recursive: true });
    await writeFile(path.join(stray, 'audio', 'clip.opus'), 'audio');
    await mkdir(path.join(root, 'meetings', 'empty leftover', 'audio'), { recursive: true });

    library = await Library.open({ root });
    expect(library.openReport).toMatchObject({
      updated: [id],
      removed: [gone],
      unreadableFolders: ['someone elses folder'],
    });
    expect(library.listMeetings().map((row) => row.title)).toEqual(['Edited on disk']);
    expect(await readFile(path.join(stray, 'audio', 'clip.opus'), 'utf8')).toBe('audio');
    expect(await readdir(path.join(root, 'meetings'))).not.toContain('empty leftover');
    await library.close();
  });

  it('follows a folder the user renamed, and survives moving the library', async () => {
    const root = await tempDir();
    let library = await Library.open({ root });
    const { id } = await seeded(library, 'Old name');
    const folder = library.meetingPaths(id).folder;
    await library.close();
    await rename(folder, path.join(root, 'meetings', 'New name'));
    const moved = path.join(await tempDir(), 'elsewhere');
    await rename(root, moved);

    library = await Library.open({ root: moved });
    expect(library.meetingPaths(id).folder).toBe(path.join(moved, 'meetings', 'New name'));
    expect(shown(await library.readTranscript(id))).toContain('budget');
    await library.close();
  });

  it('an interrupted import leaves nothing; an interrupted recording is kept and reported', async () => {
    const root = await tempDir();
    let library = await Library.open({ root });
    const importing = await library.createMeeting({
      title: 'Upload',
      source: 'imported',
      status: 'importing',
    });
    const recording = await library.createMeeting({ title: 'Live', status: 'recording' });
    const cancelled = await library.createMeeting({
      title: 'Nope',
      source: 'imported',
      status: 'importing',
    });
    expect((await library.discardImport(cancelled.id)).ok).toBe(true);
    await library.close();

    library = await Library.open({ root });
    expect(library.openReport.discardedImports).toEqual([importing.id]);
    expect(library.openReport.interruptedRecordings).toEqual([recording.id]);
    expect(library.listMeetings().map((row) => row.id)).toEqual([recording.id]);
    await library.close();
  });

  it('keeps a changed title and date across a restart without moving the folder', async () => {
    const root = await tempDir();
    let library = await Library.open({ root });
    // An older record: date-only, as early versions wrote it.
    const { id } = await library.createMeeting({ title: 'Before', date: '2026-10-28' });
    const folder = library.meetingPaths(id).meta;
    await library.updateMeeting(id, { title: 'After', date: '2026-11-13T09:30:00Z' });
    await library.close();

    library = await Library.open({ root });
    expect(library.meetingPaths(id).meta).toBe(folder);
    expect(await library.getMeeting(id)).toMatchObject({
      title: 'After',
      date: '2026-11-13T09:30:00Z',
    });
    expect(library.listMeetings()[0]).toMatchObject({ title: 'After' });
    expect((await library.search('After')).results).toHaveLength(1);
    await library.close();
  });

  it('reports a final pass the app quit during, and keeps a failure reason', async () => {
    const root = await tempDir();
    let library = await Library.open({ root });
    const running = await library.createMeeting({ title: 'Long', status: 'finalPassRunning' });
    const failed = await library.createMeeting({ title: 'Failed', status: 'ready' });
    await library.updateMeeting(failed.id, {
      status: 'transcriptionFailed',
      transcriptionFailure: 'It failed.',
    });
    await library.close();

    library = await Library.open({ root });
    expect(library.openReport.interruptedFinalPasses).toEqual([running.id]);
    expect((await library.getMeeting(failed.id)).transcriptionFailure).toBe('It failed.');
    await library.close();
  });
});

describe('delete', () => {
  it('removes folder, index entries, cache and links, and confirms it', async () => {
    const root = await tempDir();
    const library = await Library.open({ root });
    const { id, ids } = await seeded(library, 'Secret plans');
    const { id: other } = await seeded(library, 'Other');
    await library.applyCorrection(id, {
      wordIds: ids.slice(0, 1),
      replacement: 'Kiwi',
      remember: true,
    });
    const profile = library.voiceProfiles.create({
      modelId: 'm',
      embedding: new Float32Array([1, 2]),
      meetingId: id,
    });
    const files = library.meetingPaths(id);
    await writeFile(path.join(files.audioMeeting, 'chunk-0.opus'), 'audio');
    await writeFile(path.join(files.exports, 'notes.pdf'), 'pdf');
    await mkdir(path.join(root, 'cache', id));
    await writeFile(path.join(root, 'cache', id, 'peaks.bin'), 'peaks');

    expect(await library.deleteMeeting(id)).toEqual({ meetingId: id, ok: true, remaining: [] });

    expect(await readdir(path.join(root, 'meetings'))).toEqual(['2026-10-28 Other']);
    expect(await readdir(path.join(root, 'cache'))).toEqual([]);
    expect(library.listMeetings().map((row) => row.id)).toEqual([other]);
    expect(() => library.meetingPaths(id)).toThrow(MeetingNotFoundError);
    expect(library.vocabulary.list()[0]?.contexts).toEqual([]);
    expect(library.voiceProfiles.get(profile.id)?.meetingIds).toEqual([]);
    await library.close();

    const bytes = await readFile(path.join(root, 'index.sqlite'), 'latin1');
    expect(bytes).not.toContain('Secret plans');
    expect(bytes).not.toContain(id);
  });

  it('removes only learned data this meeting alone supports, and only when asked', async () => {
    const root = await tempDir();
    const library = await Library.open({ root });
    const { id, ids } = await seeded(library, 'Secret plans');
    const { id: other } = await seeded(library, 'Other');
    await library.applyCorrection(id, {
      wordIds: ids.slice(0, 1),
      replacement: 'Kiwi',
      remember: true,
    });
    const sole = library.voiceProfiles.create({
      modelId: 'm',
      embedding: new Float32Array([1, 2]),
      meetingId: id,
    });
    const shared = library.voiceProfiles.create({
      modelId: 'm',
      embedding: new Float32Array([3, 4]),
      meetingId: id,
    });
    library.voiceProfiles.grow(shared.id, new Float32Array([3, 4]), 1, other);

    const report = await library.deleteMeeting(id, false, true);

    expect(report.ok).toBe(true);
    expect(report.learned).toMatchObject({ profiles: 1, terms: 1 });
    expect(library.voiceProfiles.get(sole.id)).toBeNull();
    expect(library.voiceProfiles.get(shared.id)?.meetingIds).toEqual([other]);
    expect(library.vocabulary.list()).toEqual([]);
    await library.close();
  });

  it('keeps a term that another meeting also taught, and drops the deleting meeting from it', async () => {
    const root = await tempDir();
    const library = await Library.open({ root });
    const first = await seeded(library, 'First');
    const second = await seeded(library, 'Second');
    for (const m of [first, second]) {
      await library.applyCorrection(m.id, {
        wordIds: m.ids.slice(0, 1),
        replacement: 'Kiwi',
        remember: true,
      });
    }
    expect(library.vocabulary.list()).toHaveLength(1);

    const report = await library.deleteMeeting(first.id, false, true);

    expect(report.learned).toMatchObject({ profiles: 0, terms: 0 });
    const kept = library.vocabulary.list();
    expect(kept).toHaveLength(1);
    expect(kept[0]?.contexts.map((c) => c.meetingId)).toEqual([second.id]);
    await library.close();
  });

  it('does not deadlock when a profile assignment holds the global lock and wants this meeting', async () => {
    const root = await tempDir();
    const library = await Library.open({ root });
    const { id } = await seeded(library, 'Secret plans');
    const profile = library.voiceProfiles.create({
      modelId: 'm',
      embedding: new Float32Array([1, 2]),
      meetingId: id,
    });
    const locked = library as unknown as {
      withLock<T>(key: string, work: () => Promise<T>): Promise<T>;
    };
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let held!: () => void;
    const holding = new Promise<void>((resolve) => (held = resolve));
    // Same order as profile matching: global lock first, then this meeting's lock.
    const assignment = locked.withLock('voice-profile-assignments', async () => {
      held();
      await gate;
      await locked.withLock(id, async () => undefined);
    });
    await holding;
    const deleting = library.deleteMeeting(id, false, true);
    release();
    const outcome = await Promise.race([
      Promise.all([assignment, deleting]).then(([, report]) => report),
      new Promise<'deadlock'>((resolve) => setTimeout(() => resolve('deadlock'), 5000)),
    ]);

    expect(outcome).not.toBe('deadlock');
    expect(library.voiceProfiles.get(profile.id)).toBeNull();
    await library.close();
  });

  it('reports a requested profile removal that could not finish', async () => {
    const root = await tempDir();
    const library = await Library.open({ root });
    const { id } = await seeded(library, 'Secret plans');
    library.voiceProfiles.create({
      modelId: 'm',
      embedding: new Float32Array([1, 2]),
      meetingId: id,
    });
    const failing = library as unknown as { unlinkVoiceProfile: () => Promise<never> };
    vi.spyOn(failing, 'unlinkVoiceProfile').mockRejectedValue(new Error('busy'));

    const report = await library.deleteMeeting(id, false, true);

    expect(report.learned).toMatchObject({ profiles: 0, profilesFailed: 1 });
    await library.close();
  });

  it('keeps learned data by default and reports nothing about it', async () => {
    const root = await tempDir();
    const library = await Library.open({ root });
    const { id, ids } = await seeded(library, 'Secret plans');
    await library.applyCorrection(id, {
      wordIds: ids.slice(0, 1),
      replacement: 'Kiwi',
      remember: true,
    });
    const profile = library.voiceProfiles.create({
      modelId: 'm',
      embedding: new Float32Array([1, 2]),
      meetingId: id,
    });
    const report = await library.deleteMeeting(id);
    expect(report.learned).toBeUndefined();
    expect(library.voiceProfiles.get(profile.id)).not.toBeNull();
    expect(library.vocabulary.list()).toHaveLength(1);
    await library.close();
  });

  it.each(['undo', 'redo'] as const)(
    'never recreates deleted meeting vocabulary through %s',
    async (direction) => {
      const library = await Library.open({ root: await tempDir() });
      const { id, ids } = await seeded(library);
      await library.applyCorrection(id, {
        wordIds: ids.slice(3, 5),
        replacement: 'Synthetic person',
        remember: true,
      });
      const term = library.vocabulary.list()[0]!;
      library.vocabulary.delete(term.id);
      if (direction === 'redo') {
        library.vocabulary.undo();
        expect(library.vocabulary.undoState().canRedo).toBe(true);
      } else {
        expect(library.vocabulary.undoState().canUndo).toBe(true);
      }

      expect((await library.deleteMeeting(id)).ok).toBe(true);
      expect(library.vocabulary.undoState()).toEqual({ canUndo: false, canRedo: false });
      library.vocabulary[direction]();
      expect(library.vocabulary.list().flatMap((item) => item.contexts)).toEqual([]);
      const sources = library.vocabulary.list().flatMap((item) => item.misheard);
      expect(sources).not.toContain('jon smith');
      await library.close();
    },
  );

  it('deleting a voice profile zeroes its data on disk', async () => {
    const root = await tempDir();
    const library = await Library.open({ root });
    const marker = new Float32Array([1234.5678, 8765.4321, 1111.2222]);
    const profile = library.voiceProfiles.create({ modelId: 'm', embedding: marker });
    const needle = Buffer.from(marker.buffer);
    expect((await readFile(path.join(root, 'index.sqlite'))).includes(needle)).toBe(true);
    library.voiceProfiles.delete(profile.id);
    await library.close();
    expect((await readFile(path.join(root, 'index.sqlite'))).includes(needle)).toBe(false);
  });

  itPermissions(
    'reports failure when the folder cannot go, keeps the meeting, and a retry finishes',
    async () => {
      const root = await tempDir();
      const library = await Library.open({ root });
      const { id } = await seeded(library);
      const meetings = path.join(root, 'meetings');
      await chmod(meetings, 0o555);
      const failed = await library.deleteMeeting(id);
      await chmod(meetings, 0o755);

      expect(failed.ok).toBe(false);
      expect(failed.remaining.length).toBeGreaterThan(0);
      expect(failed.remaining).toContain('index:meetings');
      expect(library.listMeetings()).toHaveLength(1);
      expect((await library.readTranscript(id)).segments).toHaveLength(1);

      expect((await library.deleteMeeting(id)).ok).toBe(true);
      await library.close();
    },
  );

  itPermissions('reports a cache file that would not go, and the next open sweeps it', async () => {
    const root = await tempDir();
    let library = await Library.open({ root });
    const { id } = await seeded(library);
    const cache = path.join(root, 'cache', id);
    await mkdir(cache);
    await writeFile(path.join(cache, 'peaks.bin'), 'x');
    await chmod(cache, 0o555);
    const report = await library.deleteMeeting(id);
    await chmod(cache, 0o755);
    expect(report.ok).toBe(false);
    expect(report.remaining).toEqual([cache]);
    await library.close();

    library = await Library.open({ root });
    expect(await readdir(path.join(root, 'cache'))).toEqual([]);
    await library.close();
  });

  it('does not report an abandoned journal temporary file as a retained meeting copy', async () => {
    const root = await tempDir();
    const library = await Library.open({ root });
    const { id } = await seeded(library);
    await writeFile(path.join(root, 'index.sqlite.upgrade-state.json.tmp'), 'incomplete');
    expect(await library.deleteMeeting(id)).toEqual({ meetingId: id, ok: true, remaining: [] });
    await library.close();
  });

  it('does not verify a delete while an upgrade snapshot may retain the meeting', async () => {
    const root = await tempDir();
    const library = await Library.open({ root });
    const { id } = await seeded(library);
    const backup = path.join(root, 'index.sqlite.upgrade-synthetic');
    await writeFile(backup, await readFile(path.join(root, 'index.sqlite')));

    const report = await library.deleteMeeting(id);
    expect(report.ok).toBe(false);
    expect(report.remaining).toContain(backup);
    expect(library.listMeetings()).toEqual([]);
    await library.close();

    // The copy is retained for review, not silently removed by deletion.
    expect((await readFile(backup)).length).toBeGreaterThan(0);
    await rm(backup);
    const reopened = await Library.open({ root });
    expect(reopened.listMeetings()).toEqual([]);
    await reopened.close();
  });

  it('reports a copy of the meeting left in the library', async () => {
    const root = await tempDir();
    const library = await Library.open({ root });
    const { id } = await seeded(library);
    const copy = path.join(root, 'meetings', 'Copy of meeting');
    await mkdir(copy);
    await writeFile(path.join(copy, 'meeting.json'), await readFile(library.meetingPaths(id).meta));
    const report = await library.deleteMeeting(id);
    expect(report.ok).toBe(false);
    expect(report.remaining).toEqual([copy]);
    await library.close();
  });

  it('a crash mid-delete is finished on the next open, not resurrected', async () => {
    const root = await tempDir();
    let library = await Library.open({ root });
    const { id } = await seeded(library);
    const folder = library.meetingPaths(id).folder;
    await library.close();
    await rename(folder, path.join(root, 'meetings', `.deleting-${id}`));

    library = await Library.open({ root });
    expect(library.openReport.finishedDeletes).toEqual([id]);
    expect(library.listMeetings()).toEqual([]);
    expect(await readdir(path.join(root, 'meetings'))).toEqual([]);
    await library.close();
  });

  it('rejects an index row that points outside the library', async () => {
    const library = await Library.open({ root: await tempDir() });
    const { id } = await seeded(library);
    const db = (
      library as unknown as { db: { prepare(sql: string): { run(...a: string[]): void } } }
    ).db;
    db.prepare('UPDATE meetings SET folder = ? WHERE id = ?').run('../../etc', id);
    await expect(library.deleteMeeting(id)).rejects.toThrow('plain name');
    await library.close();
  });

  it('refuses an unknown meeting', async () => {
    const library = await Library.open({ root: await tempDir() });
    await expect(library.deleteMeeting('nope')).rejects.toBeInstanceOf(MeetingNotFoundError);
    await library.close();
  });
});

describe('profile change undo', () => {
  it('restores a merged pair and its embeddings, but never undoes a permanent delete', async () => {
    const library = await Library.open({ root: await tempDir() });
    const store = library.voiceProfiles;
    const first = store.create({
      name: 'Invented one',
      modelId: 'invented-model',
      embedding: new Float32Array([1, 0]),
    });
    const second = store.create({
      name: 'Invented two',
      modelId: 'invented-model',
      embedding: new Float32Array([0, 1]),
    });
    store.rename(first.id, 'Invented changed');
    expect(store.undoState().nextUndo).toBe('rename');
    store.undo();
    expect(store.get(first.id)?.name).toBe('Invented one');
    store.redo();
    expect(store.get(first.id)?.name).toBe('Invented changed');
    store.merge(first.id, second.id);
    expect(store.get(first.id)).toBeNull();
    expect(store.undoState().nextUndo).toBe('merge');
    store.undo();
    expect(store.get(first.id)?.embedding).toEqual(new Float32Array([1, 0]));
    store.redo();
    expect(store.get(first.id)).toBeNull();
    store.delete(second.id);
    expect(store.undoState()).toMatchObject({ canUndo: false, canRedo: false });
    await library.close();
  });
});

describe('auto-delete', () => {
  const DAY = 86_400_000;
  const start = Date.parse('2026-01-01T00:00:00.000Z');

  async function aged(clock: {
    t: number;
  }): Promise<{ library: Library; old: string; young: string; root: string }> {
    const root = await tempDir();
    const library = await Library.open({ root, now: () => new Date(clock.t) });
    const { id: old } = await seeded(library, 'Old');
    await writeFile(path.join(library.meetingPaths(old).audioMeeting, 'chunk.opus'), 'audio');
    clock.t += 20 * DAY;
    const { id: young } = await seeded(library, 'Young');
    await writeFile(path.join(library.meetingPaths(young).audioMicrophone, 'chunk.opus'), 'audio');
    clock.t += 10 * DAY;
    return { library, old, young, root };
  }

  it('does nothing on Never', async () => {
    const clock = { t: start };
    const { library } = await aged(clock);
    clock.t += 5000 * DAY;
    expect((await library.runAutoDelete()).results).toEqual([]);
    expect(library.listMeetings()).toHaveLength(2);
    await library.close();
  });

  it('audio only: removes exactly the old audio, once, and keeps the transcript', async () => {
    const clock = { t: start };
    const { library, old, young } = await aged(clock);
    library.settings.setAutoDelete({ period: '30d', scope: 'audio' });
    expect(library.previewAutoDelete().map((row) => row.id)).toEqual([old]);

    const run = await library.runAutoDelete();
    expect(run.results).toEqual([{ meetingId: old, ok: true, remaining: [] }]);
    const files = library.meetingPaths(old);
    await expect(readdir(files.audio)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(shown(await library.readTranscript(old))).toContain('budget');
    expect((await library.getMeeting(old)).audioDeletedAt).not.toBeNull();
    expect(await readdir(library.meetingPaths(young).audioMicrophone)).toEqual(['chunk.opus']);
    expect((await library.runAutoDelete()).results).toEqual([]);
    await library.close();
  });

  it('coalesces overlapping retention runs and never deletes one meeting twice', async () => {
    const clock = { t: start };
    const { library, old, young } = await aged(clock);
    library.settings.setAutoDelete({ period: '30d', scope: 'meeting' });
    const first = library.runAutoDelete();
    const second = library.runAutoDelete();
    expect(second).toBe(first);
    const [a, b] = await Promise.all([first, second]);
    expect(a).toEqual(b);
    expect(a.results.map((result) => result.meetingId)).toEqual([old]);
    expect(a.results[0]?.ok).toBe(true);
    expect(library.listMeetings().map((row) => row.id)).toEqual([young]);
    await library.close();
  });

  it('whole meeting: removes exactly the old meeting', async () => {
    const clock = { t: start };
    const { library, young } = await aged(clock);
    library.settings.setAutoDelete({ period: '30d', scope: 'meeting' });
    const run = await library.runAutoDelete();
    expect(run.results.every((result) => result.ok)).toBe(true);
    expect(library.listMeetings().map((row) => row.id)).toEqual([young]);
    await library.close();
  });

  it.each([
    ['15d', 15],
    ['30d', 30],
    ['60d', 60],
    ['90d', 90],
    ['180d', 180],
    ['1y', 365],
  ] as const)('%s fires at the boundary and not a moment before', async (period, days) => {
    const clock = { t: start };
    const library = await Library.open({ root: await tempDir(), now: () => new Date(clock.t) });
    await seeded(library);
    library.settings.setAutoDelete({ period, scope: 'meeting' });
    clock.t = start + days * DAY - 1;
    expect(library.previewAutoDelete()).toEqual([]);
    clock.t = start + days * DAY;
    expect(library.previewAutoDelete()).toHaveLength(1);
    await library.close();
  });

  it('counts from when an import arrived, not the old date on the file', async () => {
    const clock = { t: start };
    const library = await Library.open({ root: await tempDir(), now: () => new Date(clock.t) });
    await library.createMeeting({ title: 'Old file', date: '2019-05-05', source: 'imported' });
    library.settings.setAutoDelete({ period: '30d', scope: 'meeting' });
    expect(library.previewAutoDelete()).toEqual([]);
    await library.close();
  });

  it('waits while recording and never touches unfinished meetings', async () => {
    const clock = { t: start };
    const library = await Library.open({ root: await tempDir(), now: () => new Date(clock.t) });
    const { id } = await seeded(library);
    const recording = await library.createMeeting({ title: 'Live', status: 'recording' });
    library.settings.setAutoDelete({ period: '30d', scope: 'meeting' });
    clock.t += 400 * DAY;
    expect((await library.runAutoDelete()).deferred).toBe(true);
    expect(library.listMeetings()).toHaveLength(2);

    await library.updateMeeting(recording.id, { status: 'importing' });
    const run = await library.runAutoDelete();
    expect(run.results.map((result) => result.meetingId)).toEqual([id]);
    expect(library.listMeetings().map((row) => row.id)).toEqual([recording.id]);
    await library.close();
  });

  it('runs on start and on its timer, and stops', async () => {
    const clock = { t: start };
    const library = await Library.open({ root: await tempDir(), now: () => new Date(clock.t) });
    await seeded(library);
    library.settings.setAutoDelete({ period: '30d', scope: 'meeting' });
    clock.t += 31 * DAY;
    const stop = library.startAutoDeleteSchedule(5);
    await expect.poll(() => library.listMeetings().length).toBe(0);
    await seeded(library);
    clock.t += 31 * DAY;
    await expect.poll(() => library.listMeetings().length).toBe(0);
    stop();
    await library.close();
  });

  itPermissions('a failed audio delete is reported and retried', async () => {
    const clock = { t: start };
    const library = await Library.open({ root: await tempDir(), now: () => new Date(clock.t) });
    const { id } = await seeded(library);
    const files = library.meetingPaths(id);
    await writeFile(path.join(files.audioMeeting, 'chunk.opus'), 'audio');
    await chmod(files.audio, 0o555);
    library.settings.setAutoDelete({ period: '30d', scope: 'audio' });
    clock.t += 31 * DAY;
    const run = await library.runAutoDelete();
    await chmod(files.audio, 0o755);
    expect(run.results[0]?.ok).toBe(false);
    expect((await library.getMeeting(id)).audioDeletedAt).toBeNull();
    expect((await library.runAutoDelete()).results[0]?.ok).toBe(true);
    await library.close();
  });
});

describe('search', () => {
  it('finds titles, dates and transcript text, with a playable time', async () => {
    const library = await Library.open({ root: await tempDir() });
    const a = await seeded(library, 'Budget review', 'nothing of note here', '2026-03-01');
    const b = await seeded(library, 'Standup', 'the budget slipped again today', '2026-04-02');
    await seeded(library, 'Lunch', 'sandwiches', '2026-05-03');

    const byText = await library.search('budget');
    expect(byText.results.map((r) => r.meeting.id)).toEqual([b.id, a.id]);
    expect(byText.results[0]).toMatchObject({ matchedIn: ['transcript'], hitCount: 1 });
    expect(byText.results[0]?.hits[0]).toMatchObject({ startMs: 500, speakerId: 'a' });
    expect(byText.results[1]?.matchedIn).toEqual(['title or date']);

    expect((await library.search('2026-05')).results.map((r) => r.meeting.title)).toEqual([
      'Lunch',
    ]);
    await library.close();
  });

  it('searches corrected text, ignores case and accents, and crosses segments', async () => {
    const library = await Library.open({ root: await tempDir() });
    const { id, ids } = await seeded(library, 'Sync', 'we met jon smith at the cafe');
    await library.applyCorrection(id, { wordIds: ids.slice(2, 4), replacement: 'Zoë Müller' });
    await library.appendSegments(id, [segment('s2', 'a', words('at noon', 100_000))]);

    expect((await library.search('ZOE muller')).results).toHaveLength(1);
    expect((await library.search('jon smith')).results).toHaveLength(0);
    expect((await library.search('cafe, at noon')).results[0]?.hits[0]?.snippet).toContain(
      'at noon',
    );
    await library.close();
  });

  it('treats wildcards as plain text, filters by date, skips damaged files', async () => {
    const library = await Library.open({ root: await tempDir() });
    await seeded(library, '100% done', 'hello', '2026-01-01');
    const b = await seeded(library, 'Plain', 'hello', '2026-06-01');
    expect((await library.search('%')).results.map((r) => r.meeting.title)).toEqual(['100% done']);
    expect((await library.search('hello', { fromDate: '2026-03-01' })).results).toHaveLength(1);

    await writeFile(library.meetingPaths(b.id).transcript, 'garbage');
    const outcome = await library.search('hello');
    expect(outcome.skippedMeetingIds).toEqual([b.id]);
    expect(outcome.results).toHaveLength(1);
    await library.close();
  });

  it('reads only indexed meetings, not transcript files elsewhere under the root', async () => {
    const root = await tempDir();
    const library = await Library.open({ root });
    const a = await seeded(library, 'Inside', 'hello indexedterm');
    const stray = path.join(root, 'stray-folder');
    await mkdir(stray);
    // The stray copy holds a term that exists nowhere in the library, so a scan of it would find it.
    const original = await readFile(library.meetingPaths(a.id).transcript, 'utf8');
    await writeFile(
      path.join(stray, path.basename(library.meetingPaths(a.id).transcript)),
      original.replace('indexedterm', 'strayonlyterm'),
    );
    expect((await library.search('strayonlyterm')).results).toEqual([]);
    expect((await library.search('indexedterm')).results.map((r) => r.meeting.id)).toEqual([a.id]);
    await library.close();
  });

  // Measures only library.search(), after the meetings are created: warm file cache, no indexing,
  // no cold start, no UI. 12 matching meetings have 18,001 words, the other 108 have 9,000.
  it('searches 120 meetings of 9,000 or more words within a generous limit', async () => {
    const library = await Library.open({ root: await tempDir() });
    try {
      // Creating the 120 on-disk fixtures is not part of the measured search latency.
      const setupStarted = performance.now();
      const filler = Array.from({ length: 9000 }, (_, i) => `word${i % 400}`).join(' ');
      for (let i = 0; i < 120; i += 1) {
        const text = i % 10 === 0 ? `${filler} needlephrase ${filler}` : filler;
        await seeded(library, `Meeting ${i}`, text, '2026-03-01');
        if (performance.now() - setupStarted > 60_000) {
          throw new Error(`Large-library fixture setup exceeded 60 seconds at meeting ${i + 1}`);
        }
      }
      console.log(`120 meeting fixtures prepared in ${Math.round(performance.now() - setupStarted)} ms`);
      const started = performance.now();
      const found = await library.search('needlephrase', { hitsPerMeeting: 5 });
      const elapsedMs = performance.now() - started;
      console.log(`library.search over 120 seeded meetings: ${Math.round(elapsedMs)} ms`);
      expect(found.results).toHaveLength(12);
      expect(elapsedMs).toBeLessThan(10_000);
    } finally {
      await library.close();
    }
  }, 90_000);

  it('stops when cancelled, and leaves unfinished imports out', async () => {
    const library = await Library.open({ root: await tempDir() });
    await seeded(library, 'One', 'hello');
    const { id } = await library.createMeeting({
      title: 'hello',
      source: 'imported',
      status: 'importing',
    });
    expect((await library.search('hello')).results.map((r) => r.meeting.id)).not.toContain(id);
    const signal = AbortSignal.abort();
    expect((await library.search('hello', { signal })).results).toEqual([]);
    expect(foldText(' Café, déjà-vu ')).toBe('cafe dejavu');
    await library.close();
  });
});

describe('logs', () => {
  it('keeps events and drops anything that could be transcript text or a title', async () => {
    const dir = await tempDir();
    const logger = new Logger(dir, () => new Date('2026-10-30T12:00:00Z'));
    logger.log('info', 'word-saved', {
      meetingId: 'abc-123',
      count: 3,
      ok: true,
      text: 'secretword',
      title: 'Merger',
      note: 'free text with spaces',
      detail: '/Users/me/MeetingScribe/meetings/2026-10-28 Merger/transcript.json',
      blob: { nested: 'secret' },
      audio: Buffer.from('xx'),
    });
    logger.log('info', 'free text event with secret');
    await logger.flush();
    const body = await readFile(path.join(dir, 'scrb-2026-10-30.log'), 'utf8');
    for (const banned of ['secretword', 'Merger', 'free text', 'Users', 'nested', 'secret']) {
      expect(body).not.toContain(banned);
    }
    const first = JSON.parse(body.split('\n')[0] as string) as Record<string, unknown>;
    expect(first).toMatchObject({ event: 'word-saved', meetingId: 'abc-123', count: 3, ok: true });
  });

  it('library activity leaks nothing into the logs', async () => {
    const root = await tempDir();
    const library = await Library.open({ root });
    const { id, ids } = await seeded(
      library,
      'Confidential merger',
      'zebrafish quartermaster tangerine',
    );
    await library.applyCorrection(id, { wordIds: ids.slice(0, 1), replacement: 'kiwi' });
    await library.search('quartermaster');
    await library.deleteMeeting(id);
    await library.close();
    const [file] = await readdir(path.join(root, 'logs'));
    const body = await readFile(path.join(root, 'logs', file as string), 'utf8');
    expect(body).toContain('meeting-deleted');
    for (const banned of ['Confidential', 'quartermaster', 'kiwi', 'zebrafish']) {
      expect(body).not.toContain(banned);
    }
  });

  it('keeps 14 days, drops older files, and rolls over at midnight', async () => {
    const dir = await tempDir();
    let at = new Date('2026-10-30T12:00:00Z');
    const logger = new Logger(dir, () => at);
    await writeFile(path.join(dir, 'scrb-2026-10-15.log'), 'old');
    // Holds lines up to midnight on the 17th, so part of it is still inside the 14 days.
    await writeFile(path.join(dir, 'scrb-2026-10-16.log'), 'keep');
    await writeFile(path.join(dir, 'crash-report.txt'), 'not ours');
    logger.log('info', 'one');
    await logger.flush();
    expect((await readdir(dir)).sort()).toEqual([
      'crash-report.txt',
      'scrb-2026-10-16.log',
      'scrb-2026-10-30.log',
    ]);
    at = new Date('2026-11-01T00:00:01Z');
    logger.log('info', 'two');
    await logger.flush();
    expect(await readdir(dir)).toContain('scrb-2026-11-01.log');
    expect(await readdir(dir)).not.toContain('scrb-2026-10-16.log');
  });

  it('a logging failure never reaches the caller', async () => {
    const dir = await tempDir();
    const file = path.join(dir, 'not-a-folder');
    await writeFile(file, '');
    const logger = new Logger(file);
    logger.log('info', 'x');
    await expect(logger.flush()).resolves.toBeUndefined();
  });
});

describe('library location', () => {
  it('falls back to the default and remembers a choice', async () => {
    const config = await tempDir();
    expect(await readLibraryLocation(config, '/default')).toBe('/default');
    await writeLibraryLocation(config, '/chosen');
    expect(await readLibraryLocation(config, '/default')).toBe('/chosen');
    await writeFile(path.join(config, 'library-location.json'), 'garbage');
    expect(await readLibraryLocation(config, '/default')).toBe('/default');
  });
});

describe('speaker names across the final pass (library)', () => {
  const talk = (prefix: string, toMs: number) =>
    Array.from({ length: toMs / 1000 }, (_, i) => ({
      id: `${prefix}${i}`,
      text: `${prefix}${i}`,
      startMs: i * 1000,
      endMs: (i + 1) * 1000,
    }));
  const incoming = (halves: boolean) => ({
    segments: halves
      ? [
          segment('f1', 'X', talk('x', 10_000), 'final'),
          segment('f2', 'Y', talk('y', 20_000).slice(10), 'final'),
        ]
      : [segment('f1', 'X', talk('x', 20_000), 'final')],
    speakers: halves ? [speaker('X'), speaker('Y')] : [speaker('X')],
  });
  async function liveMeeting(library: Library): Promise<string> {
    const { id } = await library.createMeeting({ title: 'Names' });
    await library.appendSegments(id, [segment('l', 'a', talk('l', 20_000))], [speaker('a')]);
    return id;
  }

  it('a rename made while the final pass is queued is carried over', async () => {
    const library = await Library.open({ root: await tempDir() });
    const id = await liveMeeting(library);
    const rename = library.renameSpeaker(id, 'a', 'Alice');
    const final = library.applyFinalPass(id, incoming(false));
    const [, result] = await Promise.all([rename, final]);
    expect(result.speakers.find((s) => s.id === 'X')).toMatchObject({ name: 'Alice' });
    await library.close();
  });

  it('a failed save leaves the live speaker untouched; a reopened flag persists and clears on merge', async () => {
    const root = await tempDir();
    let library = await Library.open({ root });
    const id = await liveMeeting(library);
    await library.renameSpeaker(id, 'a', 'Alice');
    const saved = await library.readTranscript(id);
    const { applyFinalPass } = await import('../src/corrections.ts');
    const doomed = applyFinalPass(saved, incoming(true));
    await expect(
      library.saveTranscript(id, doomed, saved.revision, {
        onStep: (at: string) => {
          if (at === 'temp-synced') throw new Error('simulated crash');
        },
      }),
    ).rejects.toThrow('simulated crash');
    await library.close();

    library = await Library.open({ root });
    const intact = await library.readTranscript(id);
    expect(intact.speakers.find((s) => s.id === 'a')).toMatchObject({ name: 'Alice' });
    expect(intact.speakers.find((s) => s.id === 'a')?.needsManualResolution).toBeUndefined();

    await library.applyFinalPass(id, incoming(true));
    await library.close();
    library = await Library.open({ root });
    const reopened = await library.readTranscript(id);
    expect(
      activeSpeakers(reopened)
        .map((s) => s.id)
        .sort(),
    ).toEqual(['X', 'Y', 'a']);
    expect(reopened.speakers.find((s) => s.id === 'a')?.needsManualResolution).toBe(true);
    const renamed = await library.renameSpeaker(id, 'a', 'Alice B');
    expect(renamed.speakers.find((s) => s.id === 'a')?.needsManualResolution).toBe(true);
    const settled = await library.mergeSpeakers(id, 'a', 'X');
    expect(settled.speakers.find((s) => s.id === 'a')?.needsManualResolution).toBeUndefined();
    await library.close();
  });
});
