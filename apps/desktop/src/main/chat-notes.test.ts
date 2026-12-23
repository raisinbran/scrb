// @vitest-environment node
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  AddChatNotesResult,
  CallName,
  ChatNotes,
  NotesPrompt,
  SaveNotesFileResult,
} from '@scrb/contracts';
import { Library } from '@scrb/storage';
import { createChatNotesHandlers } from './chat-notes.ts';
import { dispatchCall } from './dispatch.ts';

const REPLY = JSON.stringify({
  claims: [
    { kind: 'decision', lines: 'L1', claim: 'The invented page ships on Friday.' },
    { kind: 'action', lines: 'L2', claim: 'Someone will test it with 30 users.' },
    { kind: 'action', lines: 'L99', claim: 'This row cites a missing line.' },
  ],
});

describe('chat notes handlers', () => {
  let library: Library;
  let meetingId: string;
  let revealed: string[];

  const call = (name: CallName, request: object = {}) =>
    dispatchCall(
      createChatNotesHandlers(
        library,
        (file) => revealed.push(file),
        () => new Date('2026-12-22T10:00:00.000Z'),
      ),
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
  const add = async (reply = REPLY) => {
    const { revision, parts } = await value<NotesPrompt>('getNotesPrompt');
    return value<AddChatNotesResult>('addChatNotes', { revision, replies: parts.map(() => reply) });
  };

  beforeEach(async () => {
    revealed = [];
    library = await Library.open({ root: mkdtempSync(join(tmpdir(), 'scrb-chat-notes-')) });
    ({ id: meetingId } = await library.createMeeting({
      title: 'Invented: a/b',
      date: '2026-12-22T09:00:00.000Z',
      source: 'recorded',
      status: 'ready',
      durationMs: 9000,
    }));
    await say('s1', 0, 'The invented page ships on Friday');
    await say('s2', 4000, 'I will test it with users');
  });

  afterEach(() => library.close());

  it('prepares the message, stores the pasted notes and reads them back', async () => {
    const { parts } = await value<NotesPrompt>('getNotesPrompt');
    expect(parts).toHaveLength(1);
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
      items: [
        { id: 'note-1', kind: 'decision', sourceMs: 0, missing: [] },
        { id: 'note-2', kind: 'action', sourceMs: 4000, missing: ['30'] },
      ],
    });
    // The pasted reply itself is not kept.
    expect(readFileSync(library.meetingPaths(meetingId).chatNotes, 'utf8')).not.toContain('claims');
  });

  it('saves the transcript file with the meeting and shows it, but not for an older transcript', async () => {
    const { revision } = await value<NotesPrompt>('getNotesPrompt');
    const save = (part = 1) => value<SaveNotesFileResult>('saveNotesFile', { revision, part });
    const fileName = 'Invented a b-2026-12-22-for-ChatGPT.txt';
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

  it('removes one note, then all of them', async () => {
    await add();
    const left = await value<ChatNotes>('removeChatNote', { noteId: 'note-1' });
    expect(left.items.map((item) => item.id)).toEqual(['note-2']);
    expect(await call('removeChatNote', { noteId: 'note-1' })).toMatchObject({
      error: { code: 'notFound' },
    });
    await value('deleteChatNotes');
    await value('deleteChatNotes');
    expect(await value('getChatNotes')).toBeNull();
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
