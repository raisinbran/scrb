import { assertFormat, type FileFormat, type JsonObject } from './versioned.ts';

export interface ChatNotesFileLine {
  id: string;
  kind: 'agenda' | 'topic' | 'note';
  level: number;
  text: string;
  /** Null for lines that are not notes. */
  sourceMs: number | null;
  /** Names and numbers in the note that its cited lines did not contain. */
  missing: string[];
}

export interface ChatNotesAttendee {
  name: string;
  initials: string;
  representing: string;
  email: string;
  present: boolean;
}

export type ChatNotesFormat = 'minutes' | 'topics' | 'decisions';

/** `chat-notes.json`: an unchecked draft from the user's own ChatGPT. The pasted replies are not kept. */
export interface ChatNotesFile {
  schemaVersion: 1;
  meetingId: string;
  /** What the next message asks for. The agenda is the text the user pasted. */
  layout: { format: ChatNotesFormat; agenda: string };
  /** Null until a reply was read. */
  notes: {
    /** The notes are outdated once the transcript moves on from this revision. */
    transcriptRevision: number;
    addedAt: string;
    /** Rows of the pasted replies that could not be used. */
    skipped: number;
    /** The format these notes were made in; the layout may have changed since. */
    format: ChatNotesFormat;
    details: {
      location: string;
      facilitator: string;
      noteTaker: string;
      attendees: ChatNotesAttendee[];
    };
    lines: ChatNotesFileLine[];
  } | null;
}

const FORMATS: readonly unknown[] = ['minutes', 'topics', 'decisions'];
const KINDS: readonly unknown[] = ['agenda', 'topic', 'note'];

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const hasText = (value: JsonObject, ...keys: string[]) =>
  keys.every((key) => typeof value[key] === 'string');

function validate(doc: JsonObject): ChatNotesFile {
  const { layout, notes } = doc;
  assertFormat(typeof doc['meetingId'] === 'string', 'meetingId');
  assertFormat(
    isObject(layout) && FORMATS.includes(layout['format']) && hasText(layout, 'agenda'),
    'layout',
  );
  if (notes === null) return doc as unknown as ChatNotesFile;
  assertFormat(isObject(notes), 'notes');
  assertFormat(Number.isInteger(notes['transcriptRevision']), 'transcriptRevision');
  assertFormat(hasText(notes, 'addedAt'), 'addedAt');
  assertFormat(Number.isInteger(notes['skipped']), 'skipped');
  assertFormat(FORMATS.includes(notes['format']), 'format');
  const { details, lines } = notes;
  assertFormat(
    isObject(details) &&
      hasText(details, 'location', 'facilitator', 'noteTaker') &&
      Array.isArray(details['attendees']) &&
      details['attendees'].every(
        (person: unknown) =>
          isObject(person) &&
          hasText(person, 'name', 'initials', 'representing', 'email') &&
          typeof person['present'] === 'boolean',
      ),
    'details',
  );
  assertFormat(
    Array.isArray(lines) &&
      lines.every(
        (line: unknown) =>
          isObject(line) &&
          hasText(line, 'id', 'text') &&
          KINDS.includes(line['kind']) &&
          Number.isInteger(line['level']) &&
          (line['kind'] === 'note'
            ? Number.isInteger(line['sourceMs'])
            : line['sourceMs'] === null) &&
          Array.isArray(line['missing']) &&
          line['missing'].every((word) => typeof word === 'string'),
      ),
    'lines',
  );
  return doc as unknown as ChatNotesFile;
}

export const CHAT_NOTES_FORMAT: FileFormat<ChatNotesFile> = {
  name: 'chat-notes.json',
  version: 1,
  upgrades: {},
  validate,
};
