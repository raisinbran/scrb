// @vitest-environment node
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  AddChatNotesResult,
  CallName,
  ChatNotes,
  NotesLayout,
  NotesPrompt,
  SaveNotesFileResult,
} from '@scrb/contracts';
import type { ExportNotes } from '@scrb/export';
import { Library } from '@scrb/storage';
import { createChatNotesHandlers } from './chat-notes.ts';
import { dispatchCall } from './dispatch.ts';

const MINUTES = { format: 'minutes', agenda: '1. Launch\n   - Page' } as const;
const REPLY = [
  '```',
  '1. Launch [A1]',
  '   • Page [A2]',
  '      o S1: The invented page ships on Friday. [L1]',
  '         - S1: Will test it with 30 users. [L2]',
  '      o S1: This cites a missing line. [L99]',
  '2. Action Items [A3]',
  '3. Open Discussion [A4]',
  '```',
].join('\n');

describe('chat notes handlers', () => {
  let library: Library;
  let meetingId: string;
  let revealed: string[];
  let folder: string;
  let offered: string;
  let saveAs: string | null;
  let rendered: ExportNotes | null;

  const call = (name: CallName, request: object = {}) =>
    dispatchCall(
      createChatNotesHandlers({
        library,
        revealPath: (file) => revealed.push(file),
        now: () => new Date('2026-12-22T10:00:00.000Z'),
        save: {
          library,
          locationFile: join(folder, 'location.json'),
          chooseSavePath: async ({ defaultPath }) => {
            offered = defaultPath;
            return saveAs;
          },
        },
        renderNotes: async (notes) => {
          rendered = notes;
          return new Uint8Array([1, 2]);
        },
      }),
      name,
      { meetingId, ...request },
    );
  const value = async <T>(name: CallName, request?: object) => {
    const envelope = await call(name, request);
    if (!envelope.ok) throw new Error(envelope.error.message);
    return envelope.value as T;
  };
  const say = (id: string, startMs: number, text: string) =>
    library.appendSegments(meetingId, [
      {
        id,
        track: 'meeting',
        speakerId: 'person',
        pass: 'final',
        words: text.split(' ').map((word, i) => ({
          id: `${id}-${i}`,
          text: word,
          startMs: startMs + i * 100,
          endMs: startMs + i * 100 + 90,
        })),
      },
    ]);
  const pick = (layout: NotesLayout = MINUTES) => value<NotesPrompt>('setNotesLayout', { layout });
  const add = async (reply = REPLY) => {
    const { revision, parts } = await pick();
    return value<AddChatNotesResult>('addChatNotes', { revision, replies: parts.map(() => reply) });
  };

  beforeEach(async () => {
    revealed = [];
    folder = mkdtempSync(join(tmpdir(), 'scrb-chat-notes-save-'));
    saveAs = null;
    rendered = null;
    library = await Library.open({ root: mkdtempSync(join(tmpdir(), 'scrb-chat-notes-')) });
    ({ id: meetingId } = await library.createMeeting({
      title: 'Invented: a/b',
      date: '2026-12-22T09:00:00.000Z',
      source: 'recorded',
      status: 'ready',
      durationMs: 9000,
    }));
    await library.appendSegments(
      meetingId,
      [],
      [
        {
          id: 'person',
          label: 'Pat Example',
          name: null,
          userNamed: false,
          profileId: null,
          mergedInto: null,
        },
      ],
    );
    await say('s1', 0, 'The invented page ships on Friday');
    await say('s2', 4000, 'I will test it with users');
  });

  afterEach(() => library.close());

  it('prepares the message, stores the pasted notes and reads them back', async () => {
    const { parts } = await pick();
    expect(parts).toHaveLength(1);
    expect(parts[0]!.message).toContain('1. Launch [A1]');
    expect(parts[0]!.message).toContain('lines L1 to L2');
    // The screen gets the message only; the transcript goes to the file.
    expect(JSON.stringify(parts)).not.toContain('invented page');
    expect(await value('getChatNotes')).toBeNull();

    const added = await add();
    const notes = await value<ChatNotes>('getChatNotes');
    expect(added).toEqual({ ok: true, notes });
    expect(notes).toMatchObject({
      meetingId,
      addedAt: '2026-12-22T10:00:00.000Z',
      outdated: false,
      skipped: 1,
      format: 'minutes',
      details: {
        location: '',
        attendees: [{ name: 'Pat Example', initials: 'PE', present: true }],
      },
      lines: [
        { id: 'line-1', kind: 'agenda', level: 0, text: 'Launch', sourceMs: null },
        { id: 'line-2', kind: 'agenda', level: 1, text: 'Page', sourceMs: null },
        { id: 'line-3', kind: 'note', level: 2, sourceMs: 0 },
        { id: 'line-4', kind: 'note', level: 3, sourceMs: 4000 },
        { kind: 'agenda', level: 0, text: 'Action Items' },
        { kind: 'agenda', level: 0, text: 'Open Discussion' },
      ],
    });
    expect(notes.lines[3]!.missing).toContain('30');
    // The pasted reply itself is not kept.
    expect(readFileSync(library.meetingPaths(meetingId).chatNotes, 'utf8')).not.toContain('L99');
  });

  it('saves the transcript file with the meeting and shows it, but not for an older transcript', async () => {
    const { revision } = await pick();
    const save = (part = 1) => value<SaveNotesFileResult>('saveNotesFile', { revision, part });
    const fileName = 'Invented a b-2026-12-22-for-AI-chat.txt';
    expect(await save()).toEqual({ ok: true, fileName });
    expect(await save()).toEqual({ ok: true, fileName });
    const [file] = revealed;
    expect(revealed).toEqual([file, file]);
    expect(readdirSync(library.meetingPaths(meetingId).exports)).toEqual([fileName]);
    expect(readFileSync(file!, 'utf8')).toMatch(/\nL1 .+: The invented page ships on Friday\nL2 /);
    expect(await call('saveNotesFile', { revision, part: 2 })).toMatchObject({
      error: { code: 'notFound' },
    });

    await say('s3', 8000, 'One more line');
    expect(await save()).toEqual({ ok: false, reason: 'transcriptChanged' });
    expect(revealed).toHaveLength(2);
    await library.deleteMeeting(meetingId);
    expect(existsSync(file!)).toBe(false);
  });

  it('saves the notes as a Word file where the user chooses', async () => {
    expect(await call('saveNotesDocument')).toMatchObject({ error: { code: 'notFound' } });
    await add();
    expect(await value('saveNotesDocument')).toBeNull();
    expect(rendered).toBeNull();
    expect(basename(offered)).toBe('Invented a b-2026-12-22-notes.docx');

    saveAs = join(folder, 'Minutes');
    expect(await value('saveNotesDocument')).toEqual({ fileName: 'Minutes.docx' });
    expect([...readFileSync(`${saveAs}.docx`)]).toEqual([1, 2]);
    expect(rendered).toMatchObject({
      title: 'Invented: a/b',
      minutes: { attendees: [{ present: true, name: 'Pat Example (PE)' }] },
      lines: [{ level: 0, text: 'Launch' }, { level: 1 }, { level: 2 }, { level: 3 }, {}, {}],
    });

    saveAs = join(folder, 'Minutes.pdf');
    expect(await call('saveNotesDocument')).toMatchObject({ error: { code: 'conflict' } });
  });

  it('keeps the earlier notes when a reply cannot be used', async () => {
    await add();
    const before = await value('getChatNotes');
    expect(await add('Sure! Here are the main points.')).toEqual({
      ok: false,
      reason: 'unreadable',
      part: 1,
    });
    expect(await value('getChatNotes')).toEqual(before);
  });

  it('refuses replies to an older transcript, and marks saved notes outdated', async () => {
    await add();
    const { revision } = await value<NotesPrompt>('getNotesPrompt');
    await say('s3', 8000, 'One more line');
    expect(await value('addChatNotes', { revision, replies: [REPLY] })).toEqual({
      ok: false,
      reason: 'transcriptChanged',
    });
    expect(await value<ChatNotes>('getChatNotes')).toMatchObject({ outdated: true });
  });

  it('removes one note and keeps the ones below it, but never an agenda line', async () => {
    await add();
    const left = await value<ChatNotes>('removeChatNote', { noteId: 'line-3' });
    expect(left.lines.map(({ id, level }) => [id, level])).toEqual([
      ['line-1', 0],
      ['line-2', 1],
      ['line-4', 2],
      ['line-5', 0],
      ['line-6', 0],
    ]);
    for (const noteId of ['line-3', 'line-1']) {
      expect(await call('removeChatNote', { noteId })).toMatchObject({
        error: { code: 'notFound' },
      });
    }
  });

  it('keeps typed details when notes are replaced, and the agenda when they are deleted', async () => {
    await add();
    const { details } = await value<ChatNotes>('getChatNotes');
    const typed = {
      ...details,
      location: 'Room 2',
      attendees: [
        { ...details.attendees[0]!, email: 'someone@example.com' },
        { name: 'Ana Absent', initials: '', representing: '', email: '', present: false },
      ],
    };
    await value('updateNotesDetails', { details: typed });
    await add();
    expect((await value<ChatNotes>('getChatNotes')).details).toEqual(typed);

    await value('deleteChatNotes');
    await value('deleteChatNotes');
    expect(await value('getChatNotes')).toBeNull();
    expect((await value<NotesPrompt>('getNotesPrompt')).layout).toEqual(MINUTES);
    expect(await call('updateNotesDetails', { details: typed })).toMatchObject({
      error: { code: 'notFound' },
    });
  });

  it('asks for a format the first time, then offers the one picked last', async () => {
    const first = await value<NotesPrompt>('getNotesPrompt');
    expect(first).toMatchObject({ layout: null, parts: [] });
    expect(
      await call('addChatNotes', { revision: first.revision, replies: [REPLY] }),
    ).toMatchObject({ error: { code: 'conflict' } });
    await pick({ format: 'topics', agenda: '' });

    const other = await library.createMeeting({
      title: 'Other',
      source: 'recorded',
      status: 'ready',
      durationMs: 1,
    });
    const id = meetingId;
    meetingId = other.id;
    await say('o1', 0, 'Another invented line');
    expect((await value<NotesPrompt>('getNotesPrompt')).layout).toEqual({
      format: 'topics',
      agenda: '',
    });
    // Notes made earlier keep the format they were made in.
    meetingId = id;
    await add();
    await pick({ format: 'decisions', agenda: '' });
    expect((await value<ChatNotes>('getChatNotes')).format).toBe('minutes');
  });

  it('goes with the meeting when it is deleted', async () => {
    await add();
    const file = library.meetingPaths(meetingId).chatNotes;
    expect(existsSync(file)).toBe(true);
    await library.deleteMeeting(meetingId);
    expect(existsSync(file)).toBe(false);
  });

  it('refuses while the final transcript is not ready, with no text, and for unknown meetings', async () => {
    const make = (status: 'finalPassRunning' | 'ready') =>
      library.createMeeting({ title: 'Other', source: 'recorded', status, durationMs: 1 });
    for (const status of ['finalPassRunning', 'ready'] as const) {
      const other = await make(status);
      expect(await call('getNotesPrompt', { meetingId: other.id })).toMatchObject({
        error: { code: 'conflict' },
      });
    }
    for (const name of ['getNotesPrompt', 'getChatNotes', 'deleteChatNotes'] as const) {
      expect(await call(name, { meetingId: 'gone' })).toMatchObject({
        error: { code: 'notFound' },
      });
    }
  });
});
