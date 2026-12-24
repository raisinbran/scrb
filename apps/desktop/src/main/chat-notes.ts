import { randomUUID } from 'node:crypto';
import { mkdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import {
  ContractError,
  type AddChatNotesResult,
  type BackendCalls,
  type ChatNotes,
  type NotesDetails,
  type NotesFormat,
  type NotesPrompt,
  type SaveNotesFileResult,
} from '@scrb/contracts';
import type { ExportNotes } from '@scrb/export';
import {
  atomicWriteFile,
  StaleRevisionError,
  type ChatNotesFile,
  type ChatNotesFileLine,
  type Library,
  type MeetingMeta,
} from '@scrb/storage';
import { buildNotesParts, initialsOf, readNotesReplies } from '@scrb/summary';
import type { CallHandlers } from './dispatch.ts';
import { exportFileStem, ExportRefused, saveWithDialog, type SaveDialogDeps } from './export.ts';
import type { NotesDocxRenderer } from './export-worker.ts';
import { requireMeeting, toEngineTranscript, UNKNOWN_SPEAKER } from './meetings.ts';

type Request<K extends keyof BackendCalls> = BackendCalls[K]['request'];

type SavedNotes = NonNullable<ChatNotesFile['notes']>;

const LAST_FORMAT_KEY = 'chatNotes.lastFormat';
const FORMATS: readonly unknown[] = ['minutes', 'topics', 'decisions'] satisfies NotesFormat[];
const isFormat = (value: unknown): value is NotesFormat => FORMATS.includes(value);

const WHEN: Intl.DateTimeFormatOptions = {
  year: 'numeric',
  month: 'long',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZoneName: 'short',
};
const NO_DETAILS: NotesDetails = { location: '', facilitator: '', noteTaker: '', attendees: [] };

/** Adds everyone who spoke and is not listed yet. What the user typed stays. */
function withSpeakers(details: NotesDetails, speakers: string[]): NotesDetails {
  const attendees = [...details.attendees];
  for (const [name, initials] of initialsOf(speakers)) {
    if (name === UNKNOWN_SPEAKER) continue;
    const at = attendees.findIndex((person) => person.name === name);
    if (at >= 0) attendees[at] = { ...attendees[at]!, initials };
    else attendees.push({ name, initials, representing: '', email: '', present: true });
  }
  return { ...details, attendees };
}

/** Lines below the removed one move up a level. Null when there is no such line, or it is the agenda's. */
function withoutLine(lines: ChatNotesFileLine[], id: string): ChatNotesFileLine[] | null {
  const at = lines.findIndex((line) => line.id === id);
  const removed = lines[at];
  if (!removed || removed.kind === 'agenda') return null;
  const next = lines.findIndex((line, i) => i > at && line.level <= removed.level);
  const end = next < 0 ? lines.length : next;
  return lines.flatMap((line, i) => {
    if (i === at) return [];
    return [i > at && i < end ? { ...line, level: line.level - 1 } : line];
  });
}

export interface ChatNotesDeps {
  library: Library;
  revealPath(file: string): void;
  save: SaveDialogDeps;
  renderNotes: NotesDocxRenderer;
  now?(): Date;
}

/** The notes as the screen shows them, for a Word file. */
function toExportNotes({ title, date }: MeetingMeta, notes: SavedNotes): ExportNotes {
  const { details, format, lines } = notes;
  return {
    title,
    notice: 'Unchecked draft from an AI chat',
    minutes:
      format === 'minutes'
        ? {
            fields: [
              ['Subject:', title],
              ['Date/Time:', new Date(date).toLocaleString(undefined, WHEN)],
              ['Location:', details.location],
              ['Meeting facilitator:', details.facilitator],
              ['Note taker(s):', details.noteTaker],
            ],
            attendees: details.attendees.map(({ initials, ...person }) => ({
              ...person,
              name: initials ? `${person.name} (${initials})` : person.name,
            })),
            distribution: details.attendees
              .map(({ name }) => name)
              .filter(Boolean)
              .join('; '),
          }
        : null,
    lines: lines.map(({ level, text }) => {
      const label = format === 'topics' ? /^(?:Decision|Action|Open):/.exec(text)?.[0] : undefined;
      return label ? { level, label, text: text.slice(label.length).trim() } : { level, text };
    }),
  };
}

/** Meeting notes from the user's own AI chat. Nothing here sends anything: the user carries the text both ways. */
export function createChatNotesHandlers({
  library,
  revealPath,
  save,
  renderNotes,
  now = () => new Date(),
}: ChatNotesDeps): CallHandlers {
  const toNotes = async (file: ChatNotesFile): Promise<ChatNotes | null> => {
    if (!file.notes) return null;
    const { transcriptRevision, ...notes } = file.notes;
    const { revision } = await library.readTranscript(file.meetingId);
    return { meetingId: file.meetingId, ...notes, outdated: revision !== transcriptRevision };
  };

  /** The saved notes after `change`; `notFound` when there are none or it returns null. */
  const changeNotes = async (
    meetingId: string,
    message: string,
    change: (notes: SavedNotes) => SavedNotes | null,
  ): Promise<ChatNotes> => {
    await requireMeeting(library, meetingId);
    const file = await library.updateChatNotes(meetingId, (current) => {
      const notes = current?.notes && change(current.notes);
      return notes ? { layout: current.layout, notes } : null;
    });
    const notes = file && (await toNotes(file));
    if (!notes) throw new ContractError({ code: 'notFound', message });
    return notes;
  };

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
    if (engine.lines.length === 0) {
      throw new ContractError({
        code: 'conflict',
        message: 'This meeting has no transcript text.',
      });
    }
    const saved = (await library.readChatNotes(meetingId))?.layout;
    const last = library.settings.get<unknown>(LAST_FORMAT_KEY, null);
    const layout = saved ?? (isFormat(last) ? { format: last, agenda: '' } : null);
    return {
      revision: transcript.revision,
      engine,
      layout,
      parts: layout ? buildNotesParts(engine, layout) : [],
      stem: exportFileStem(title, date),
    };
  };

  const promptOf = async (meetingId: string): Promise<NotesPrompt> => {
    const { revision, layout, parts } = await prepare(meetingId);
    return {
      meetingId,
      revision,
      layout,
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
  };

  return {
    getNotesPrompt: (request) => promptOf((request as Request<'getNotesPrompt'>).meetingId),
    setNotesLayout: async (request): Promise<NotesPrompt> => {
      const { meetingId, layout } = request as Request<'setNotesLayout'>;
      await requireMeeting(library, meetingId);
      await library.updateChatNotes(meetingId, (current) => ({
        layout,
        notes: current?.notes ?? null,
      }));
      library.settings.set(LAST_FORMAT_KEY, layout.format);
      return promptOf(meetingId);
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
      const fileName = `${current.stem}-for-AI-chat${suffix}.txt`;
      const target = path.join(actual, fileName);
      await atomicWriteFile(target, wanted.file);
      revealPath(target);
      return { ok: true, fileName };
    },
    addChatNotes: async (request): Promise<AddChatNotesResult> => {
      const { meetingId, revision, replies } = request as Request<'addChatNotes'>;
      const current = await prepare(meetingId);
      if (current.revision !== revision) return { ok: false, reason: 'transcriptChanged' };
      const { engine, layout, parts } = current;
      if (!layout) {
        throw new ContractError({ code: 'conflict', message: 'Pick a notes format first.' });
      }
      const read = readNotesReplies(engine, layout, parts, replies);
      if (!read.ok) return read;
      const speakers = engine.lines.map((line) => line.speaker);
      try {
        const file = await library.updateChatNotes(
          meetingId,
          (before) => ({
            layout,
            notes: {
              transcriptRevision: revision,
              addedAt: now().toISOString(),
              skipped: read.skipped,
              format: layout.format,
              details: withSpeakers(before?.notes?.details ?? NO_DETAILS, speakers),
              lines: read.lines.map((line, index) => ({
                id: `line-${index + 1}`,
                kind: line.kind,
                level: line.level,
                text: line.text,
                sourceMs: line.kind === 'note' ? Math.round(line.startSec * 1000) : null,
                missing: line.kind === 'note' ? line.missing : [],
              })),
            },
          }),
          revision,
        );
        return { ok: true, notes: (await toNotes(file!))! };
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
    updateNotesDetails: (request) => {
      const { meetingId, details } = request as Request<'updateNotesDetails'>;
      return changeNotes(meetingId, 'This meeting has no notes.', (notes) => ({
        ...notes,
        details,
      }));
    },
    removeChatNote: (request) => {
      const { meetingId, noteId } = request as Request<'removeChatNote'>;
      return changeNotes(meetingId, 'That note no longer exists.', (notes) => {
        const lines = withoutLine(notes.lines, noteId);
        return lines && { ...notes, lines };
      });
    },
    saveNotesDocument: async (request): Promise<{ fileName: string } | null> => {
      const { meetingId } = request as Request<'saveNotesDocument'>;
      const meeting = await requireMeeting(library, meetingId);
      const notes = (await library.readChatNotes(meetingId))?.notes;
      if (!notes)
        throw new ContractError({ code: 'notFound', message: 'This meeting has no notes.' });
      try {
        const target = await saveWithDialog(
          save,
          meeting,
          'docx',
          randomUUID(),
          () => renderNotes(toExportNotes(meeting, notes)),
          '-notes',
        );
        return target === null ? null : { fileName: path.basename(target) };
      } catch (error) {
        if (error instanceof ExportRefused)
          throw new ContractError({ code: 'conflict', message: error.message });
        throw error;
      }
    },
    deleteChatNotes: async (request) => {
      const { meetingId } = request as Request<'deleteChatNotes'>;
      await requireMeeting(library, meetingId);
      await library.updateChatNotes(meetingId, (current) =>
        current?.notes ? { layout: current.layout, notes: null } : null,
      );
    },
  };
}
