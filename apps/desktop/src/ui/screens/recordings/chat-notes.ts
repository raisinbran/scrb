import type { ChatNote, ChatNoteKind, ChatNotes } from '@scrb/contracts';
import { formatElapsed } from '../../lib/format.ts';

export const NOTE_GROUPS: [ChatNoteKind, string][] = [
  ['decision', 'Decisions'],
  ['action', 'Action items'],
  ['open', 'Left open'],
];

/** Same rule as the backend, which has the last word: a code block or bare JSON with a claims list. */
export function isReadableReply(reply: string): boolean {
  const fenced = [...reply.matchAll(/```[a-z]*\s*([\s\S]*?)```/gi)].map((match) => match[1]!);
  return [...fenced, reply].some((text) => {
    try {
      const body = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) as {
        claims?: unknown;
      };
      return Array.isArray(body.claims);
    } catch {
      return false;
    }
  });
}

export function missingText(missing: ChatNote['missing']): string {
  const quoted = missing.map((word) => `"${word}"`);
  const last = quoted.pop();
  return quoted.length === 0
    ? `Check: ${last} is not in those lines`
    : `Check: ${quoted.join(', ')} and ${last} are not in those lines`;
}

/** Plain text for pasting elsewhere. The draft label goes along, so it is not mistaken for minutes. */
export function formatNotesForCopy({ items }: ChatNotes): string {
  const groups = NOTE_GROUPS.map(([kind, title]) => ({
    title,
    notes: items.filter((item) => item.kind === kind),
  })).filter(({ notes }) => notes.length > 0);
  return [
    'Meeting notes (unchecked draft from ChatGPT)',
    ...groups.map(({ title, notes }) =>
      [title, ...notes.map((note) => `- ${note.text} (${formatElapsed(note.sourceMs)})`)].join(
        '\n',
      ),
    ),
  ].join('\n\n');
}
