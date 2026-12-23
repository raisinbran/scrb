import { mkdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import {
  ContractError,
  type AddChatNotesResult,
  type BackendCalls,
  type ChatNotes,
  type NotesPrompt,
  type SaveNotesFileResult,
} from '@scrb/contracts';
import {
  atomicWriteFile,
  StaleRevisionError,
  type ChatNotesFile,
  type Library,
} from '@scrb/storage';
import { buildNotesParts, readNotesReplies } from '@scrb/summary';
import type { CallHandlers } from './dispatch.ts';
import { exportFileStem } from './export.ts';
import { requireMeeting, toEngineTranscript } from './meetings.ts';

type Request<K extends keyof BackendCalls> = BackendCalls[K]['request'];

/** Meeting notes from the user's own ChatGPT. Nothing here sends anything: the user carries the text both ways. */
export function createChatNotesHandlers(
  library: Library,
  revealPath: (file: string) => void,
  now: () => Date = () => new Date(),
): CallHandlers {
  const toNotes = async (file: ChatNotesFile): Promise<ChatNotes> => ({
    meetingId: file.meetingId,
    addedAt: file.addedAt,
    outdated: (await library.readTranscript(file.meetingId)).revision !== file.transcriptRevision,
    skipped: file.skipped,
    items: file.items,
  });

  const prepare = async (meetingId: string) => {
    const { status, title, date } = await requireMeeting(library, meetingId);
    if (status === 'recording' || status === 'importing' || status === 'finalPassRunning') {
      throw new ContractError({
        code: 'conflict',
        message: "The final transcript isn't ready yet.",
      });
    }
    const transcript = await library.readTranscript(meetingId);
    const { engine } = toEngineTranscript(transcript);
    const parts = buildNotesParts(engine);
    if (parts.length === 0) {
      throw new ContractError({
        code: 'conflict',
        message: 'This meeting has no transcript text.',
      });
    }
    return { revision: transcript.revision, engine, parts, stem: exportFileStem(title, date) };
  };

  return {
    getNotesPrompt: async (request): Promise<NotesPrompt> => {
      const { meetingId } = request as Request<'getNotesPrompt'>;
      const { revision, parts } = await prepare(meetingId);
      return {
        meetingId,
        revision,
        // The transcript itself goes to the file, not to the screen.
        parts: parts.map(({ part, total, firstLine, lastLine, level, message }) => ({
          part,
          total,
          firstLine,
          lastLine,
          level,
          message,
        })),
      };
    },
    saveNotesFile: async (request): Promise<SaveNotesFileResult> => {
      const { meetingId, revision, part } = request as Request<'saveNotesFile'>;
      const current = await prepare(meetingId);
      if (current.revision !== revision) return { ok: false, reason: 'transcriptChanged' };
      const wanted = current.parts[part - 1];
      if (!wanted) {
        throw new ContractError({ code: 'notFound', message: 'That part does not exist.' });
      }
      const folder = library.meetingPaths(meetingId).exports;
      await mkdir(folder, { recursive: true });
      const [root, actual] = await Promise.all([realpath(library.paths.root), realpath(folder)]);
      if (!actual.startsWith(root + path.sep)) throw new Error('exports folder outside library');
      const suffix = wanted.total > 1 ? `-part-${part}-of-${wanted.total}` : '';
      const fileName = `${current.stem}-for-ChatGPT${suffix}.txt`;
      const target = path.join(actual, fileName);
      await atomicWriteFile(target, wanted.file);
      revealPath(target);
      return { ok: true, fileName };
    },
    addChatNotes: async (request): Promise<AddChatNotesResult> => {
      const { meetingId, revision, replies } = request as Request<'addChatNotes'>;
      const current = await prepare(meetingId);
      if (current.revision !== revision) return { ok: false, reason: 'transcriptChanged' };
      const read = readNotesReplies(current.engine, current.parts, replies);
      if (!read.ok) return read;
      try {
        const file = await library.saveChatNotes(meetingId, {
          transcriptRevision: revision,
          addedAt: now().toISOString(),
          skipped: read.skipped,
          items: read.notes.map(({ kind, text, startSec, missing }, index) => ({
            id: `note-${index + 1}`,
            kind,
            text,
            sourceMs: Math.round(startSec * 1000),
            missing,
          })),
        });
        return { ok: true, notes: await toNotes(file) };
      } catch (error) {
        if (error instanceof StaleRevisionError) return { ok: false, reason: 'transcriptChanged' };
        throw error;
      }
    },
    getChatNotes: async (request): Promise<ChatNotes | null> => {
      const { meetingId } = request as Request<'getChatNotes'>;
      await requireMeeting(library, meetingId);
      const file = await library.readChatNotes(meetingId);
      return file && toNotes(file);
    },
    removeChatNote: async (request): Promise<ChatNotes> => {
      const { meetingId, noteId } = request as Request<'removeChatNote'>;
      await requireMeeting(library, meetingId);
      const file = await library.removeChatNote(meetingId, noteId);
      if (!file) {
        throw new ContractError({ code: 'notFound', message: 'That note no longer exists.' });
      }
      return toNotes(file);
    },
    deleteChatNotes: async (request) => {
      const { meetingId } = request as Request<'deleteChatNotes'>;
      await requireMeeting(library, meetingId);
      await library.deleteChatNotes(meetingId);
    },
  };
}
