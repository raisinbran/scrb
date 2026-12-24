import type { ChatNotes, ChatNotesLine, NotesAttendee, NotesFormat } from '@scrb/contracts';

export const NOTES_FORMATS: { value: NotesFormat; label: string; hint: string }[] = [
  {
    value: 'minutes',
    label: 'Agenda minutes',
    hint: 'What each person said, under your agenda, with Open Discussion at the end.',
  },
  {
    value: 'topics',
    label: 'By topic',
    hint: 'Points under topics that the AI picks. Decisions and actions are marked.',
  },
  {
    value: 'decisions',
    label: 'Decisions and actions',
    hint: 'Only what was decided, who does what, and what was left open.',
  },
];

/** Whether any line carries a label the message asked for. The backend has the last word. */
export function isReadableReply(reply: string): boolean {
  return /\[[AL]\d+[^\]\n]*\]\W*$/m.test(reply);
}

export function missingText(missing: string[]): string {
  const quoted = missing.map((word) => `"${word}"`);
  const last = quoted.pop();
  return quoted.length === 0
    ? `Check: ${last} is not in those lines`
    : `Check: ${quoted.join(', ')} and ${last} are not in those lines`;
}

/** Each line's mark. Only minutes number their items; the other formats use plain headings. */
export function marksOf(lines: ChatNotesLine[], format: NotesFormat): string[] {
  let number = 0;
  return lines.map(({ level }) => {
    if (level > 0) return ['•', 'o', '-'][Math.min(level, 3) - 1]!;
    number += 1;
    return format === 'minutes' ? `${number}.` : '';
  });
}

/** "Decision: ..." in notes by topic, split so the first word can stand out. */
export function splitLabel(text: string, format: NotesFormat): [string, string] {
  const label = format === 'topics' ? /^(?:Decision|Action|Open): /.exec(text)?.[0] : undefined;
  return label ? [label.trim(), text.slice(label.length)] : ['', text];
}

export interface NotesHeading {
  title: string;
  startedAt: string;
}

export function notesWhen(iso: string): string {
  const date = new Date(iso);
  const day = date.toLocaleDateString(undefined, { dateStyle: 'long' });
  const time = date.toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'longGeneric',
  });
  return `${day} / ${time}`;
}

export const attendeeName = ({ name, initials }: NotesAttendee) =>
  initials ? `${name} (${initials})` : name;

export const distributionOf = (attendees: NotesAttendee[]) =>
  attendees
    .map(({ name }) => name)
    .filter(Boolean)
    .join('; ');

const DRAFT = 'Unchecked draft from an AI chat';

const headerFields = ({ title, startedAt }: NotesHeading, { details }: ChatNotes) => [
  ['Subject:', title],
  ['Date/Time:', notesWhen(startedAt)],
  ['Location:', details.location],
  ['Meeting facilitator:', details.facilitator],
  ['Note taker(s):', details.noteTaker],
];

/** Plain text for pasting where formatting is lost. */
export function notesAsText(heading: NotesHeading, notes: ChatNotes): string {
  const { format, lines, details } = notes;
  const marks = marksOf(lines, format);
  const body = lines.map(({ level, text }, i) =>
    `${'   '.repeat(level)}${marks[i]} ${text}`.trimEnd().replace(/^ (?=\S)/, ''),
  );
  if (format !== 'minutes') return [`${heading.title} (${DRAFT})`, '', ...body].join('\n');
  return [
    DRAFT,
    '',
    'MEETING NOTES',
    ...headerFields(heading, notes).map((field) => field.join(' ').trim()),
    '',
    'Meeting attendees:',
    ...details.attendees.map((person) =>
      [
        `${person.present ? '✓' : ' '} ${attendeeName(person)}`,
        person.representing,
        person.email,
      ].join('\t'),
    ),
    '',
    'Discussion Summary:',
    ...body,
    '',
    `Distribution: ${distributionOf(details.attendees)}`,
  ].join('\n');
}

const escape = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const LIST_STYLES = ['decimal', 'disc', 'circle', "'-  '"];

/** Real nested lists, so a word processor keeps the numbering and indentation. */
function listHtml(lines: ChatNotesLine[], format: NotesFormat): string {
  if (lines.length === 0) return '';
  const level = Math.min(...lines.map((line) => line.level));
  const starts = lines.flatMap((line, i) => (i === 0 || line.level === level ? [i] : []));
  const items = starts.map((start, i) => {
    const [label, text] = splitLabel(lines[start]!.text, format);
    const below = listHtml(lines.slice(start + 1, starts[i + 1]), format);
    return `<li>${label ? `<b>${label}</b> ` : ''}${escape(text)}${below}</li>`;
  });
  const tag = level === 0 ? 'ol' : 'ul';
  return `<${tag} style="list-style-type:${LIST_STYLES[Math.min(level, 3)]}">${items.join('')}</${tag}>`;
}

export function notesAsHtml(heading: NotesHeading, notes: ChatNotes): string {
  const { format, lines, details } = notes;
  if (format !== 'minutes') {
    const tops = lines.flatMap(({ level }, i) => (level === 0 ? [i] : []));
    const body = tops.map((top, i) => {
      const below = listHtml(lines.slice(top + 1, tops[i + 1]), format);
      return `<p><b>${escape(lines[top]!.text)}</b></p>${below}`;
    });
    return `<p>${escape(heading.title)} (${DRAFT})</p>${body.join('')}`;
  }
  const cell = (tag: 'th' | 'td', text: string) =>
    `<${tag} style="text-align:left;padding:2px 12px 2px 0">${escape(text)}</${tag}>`;
  const row = (tag: 'th' | 'td', cells: string[]) =>
    `<tr>${cells.map((text) => cell(tag, text)).join('')}</tr>`;
  return [
    `<p>${DRAFT}</p>`,
    `<p><b>MEETING NOTES</b><br>${headerFields(heading, notes)
      .map(([name, value]) => `<b>${name}</b> ${escape(value!)}`)
      .join('<br>')}</p>`,
    '<table>',
    row('th', ['', 'Meeting attendees', 'Representing', 'Email']),
    ...details.attendees.map((person) =>
      row('td', [
        person.present ? '✓' : '',
        attendeeName(person),
        person.representing,
        person.email,
      ]),
    ),
    '</table>',
    '<p><b>Discussion Summary:</b></p>',
    listHtml(lines, format),
    `<p><b>Distribution:</b> ${escape(distributionOf(details.attendees))}</p>`,
  ].join('');
}
