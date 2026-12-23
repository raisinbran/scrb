import { assertFormat, type FileFormat, type JsonObject } from './versioned.ts';

export interface ChatNoteItem {
  id: string;
  kind: 'decision' | 'action' | 'open';
  text: string;
  sourceMs: number;
  /** Names and numbers in the note that its cited lines did not contain. */
  missing: string[];
}

/** `chat-notes.json`: an unchecked draft from the user's own ChatGPT. The pasted replies are not kept. */
export interface ChatNotesFile {
  schemaVersion: 1;
  meetingId: string;
  /** The notes are outdated once the transcript moves on from this revision. */
  transcriptRevision: number;
  addedAt: string;
  /** Rows of the pasted replies that could not be used. */
  skipped: number;
  items: ChatNoteItem[];
}

const KINDS: readonly unknown[] = ['decision', 'action', 'open'];

function validate(doc: JsonObject): ChatNotesFile {
  assertFormat(typeof doc['meetingId'] === 'string', 'meetingId');
  assertFormat(Number.isInteger(doc['transcriptRevision']), 'transcriptRevision');
  assertFormat(typeof doc['addedAt'] === 'string', 'addedAt');
  assertFormat(Number.isInteger(doc['skipped']), 'skipped');
  assertFormat(Array.isArray(doc['items']), 'items');
  for (const item of doc['items'] as (JsonObject | null)[]) {
    const missing = item?.['missing'];
    assertFormat(
      typeof item?.['id'] === 'string' &&
        KINDS.includes(item['kind']) &&
        typeof item['text'] === 'string' &&
        Number.isInteger(item['sourceMs']) &&
        Array.isArray(missing) &&
        missing.every((word) => typeof word === 'string'),
      'items',
    );
  }
  return doc as unknown as ChatNotesFile;
}

export const CHAT_NOTES_FORMAT: FileFormat<ChatNotesFile> = {
  name: 'chat-notes.json',
  version: 1,
  upgrades: {},
  validate,
};
