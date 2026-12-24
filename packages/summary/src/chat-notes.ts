/**
 * Meeting notes from the user's own AI chat: builds the transcript file they attach and the message they
 * paste, and reads the replies back. No model and no network. The checks here show that a note's lines exist and that its names
 * and numbers are in them. They do not show that the lines support the note.
 */
import { initialsOf, type AgendaItem } from './agenda.js';
import { notesMessage, outlineOf, type NotesLayout } from './notes-message.js';
import { contentTokens, hasNegation, jaccard, words } from './text.js';
import type { Transcript, TranscriptLine } from './types.js';

/**
 * Longest file, counting labels: just under the longest one ChatGPT was seen to read to its end
 * (`docs/research/chatgpt-file-limits-20261222.md`).
 */
export const NOTES_PART_WORDS = 90_000;
/** Longest file, counted the same way, that ChatGPT's Instant level was seen to read to its end. */
export const NOTES_INSTANT_WORDS = 12_000;
/** Lines repeated at each cut, so a point made across the cut is read whole in one part. */
export const NOTES_OVERLAP_LINES = 8;
const MAX_NOTE_CHARS = 500;
const MIN_NOTE_WORDS = 2;
const SAME_NOTE = 0.6;

/** Line numbers start at 1 and count through the whole meeting, not the part. */
export interface NotesPart {
  part: number;
  total: number;
  firstLine: number;
  lastLine: number;
  /** The lowest ChatGPT level to suggest for a file this long. */
  level: 'instant' | 'medium';
  /** What the user pastes next to the file. */
  message: string;
  /** The transcript file's content. */
  file: string;
}

/**
 * One line of the notes, in reading order. `agenda` lines keep the agenda's own words; a `topic` came up
 * without being on the agenda; a `note` says what the transcript lines it cites show.
 */
export type NotesLine = { level: number; text: string } & (
  | { kind: 'agenda' | 'topic' }
  | {
      kind: 'note';
      firstLine: number;
      lastLine: number;
      startSec: number;
      /** Names, initials and numbers in the note that its lines do not contain. */
      missing: string[];
    }
);

export type RepliesResult =
  | { ok: true; lines: NotesLine[]; skipped: number }
  | { ok: false; part: number; reason: 'unreadable' | 'nothingUsable' };

function wordCount(text: string): number {
  return text.split(/\s+/).length;
}

function lineText(line: TranscriptLine, index: number): string {
  return `L${index + 1} ${line.speaker}: ${line.text}`;
}

/** Index ranges, inclusive. Cuts fall before a change of speaker when one is near. */
function ranges(lines: TranscriptLine[], partWords: number): [number, number][] {
  const sizes = lines.map((line, i) => wordCount(lineText(line, i)));
  const out: [number, number][] = [];
  let start = 0;
  let done = -1;
  while (done < lines.length - 1) {
    let end = start;
    let size = sizes[start]!;
    // Every part takes at least one line the part before it did not have.
    while (end + 1 < lines.length && (end <= done || size + sizes[end + 1]! <= partWords)) {
      end += 1;
      size += sizes[end]!;
    }
    if (end + 1 < lines.length) {
      const floor = Math.max(done + 1, end - NOTES_OVERLAP_LINES);
      let cut = end;
      while (cut > floor && lines[cut + 1]!.speaker === lines[cut]!.speaker) cut -= 1;
      if (lines[cut + 1]!.speaker !== lines[cut]!.speaker) end = cut;
    }
    out.push([start, end]);
    done = end;
    start = Math.max(start + 1, end + 1 - NOTES_OVERLAP_LINES);
  }
  return out;
}

export function buildNotesParts(
  transcript: Transcript,
  layout: NotesLayout,
  partWords: number = NOTES_PART_WORDS,
): NotesPart[] {
  const { lines } = transcript;
  if (lines.length === 0) return [];
  const outline = outlineOf(layout);
  const initials = initialsOf(lines.map((line) => line.speaker));
  return ranges(lines, partWords).map(([start, end], index, all) => {
    const body = lines.slice(start, end + 1).map((line, i) => lineText(line, start + i));
    const place = {
      part: index + 1,
      total: all.length,
      firstLine: start + 1,
      lastLine: end + 1,
    };
    return {
      ...place,
      level: wordCount(body.join('\n')) <= NOTES_INSTANT_WORDS ? 'instant' : 'medium',
      message: notesMessage(layout.format, outline, place, initials),
      file: [
        'Meeting transcript. Every line is labelled L<number>, then the speaker.',
        '',
        ...body,
        '',
      ].join('\n'),
    };
  });
}

interface Row {
  /** Its mark's level, before the lines above it are looked at. */
  mark: number;
  text: string;
  /** Index into the agenda. */
  agenda?: number;
  /** Every range it cites. The first one is where the note plays from. */
  lines?: [number, number][];
}

/** The lines of a reply's code blocks, or of the whole reply if it was copied without them. */
function rowsOf(reply: string, agenda: AgendaItem[]): Row[] {
  const fenced = [...reply.matchAll(/```[a-z]*[^\S\n]*\n([\s\S]*?)(?:```|$)/gi)].map((m) => m[1]!);
  const rows: Row[] = [];
  for (const raw of (fenced.length > 0 ? fenced.join('\n') : reply).split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '') continue;
    const marked = /^(?:(\d+[.)])|([•·*])|([o○◦])|([-–—]))\s+/.exec(line);
    // Text copied without its marks is most often notes.
    const mark = marked ? marked.slice(1).findIndex((group) => group !== undefined) : 2;
    const label = /(?:\s*[,;]?\s*\[(?:A\d+|L\d+(?:\s*[-–]\s*L?\d+)?(?:[,;][^\]]*)?)\])+\W*$/.exec(
      line,
    );
    const item = /\[A(\d+)\]/.exec(label?.[0] ?? '');
    const cited = [...(label?.[0] ?? '').matchAll(/L(\d+)(?:\s*[-–]\s*L?(\d+))?/g)].map(
      ([, first, last]): [number, number] => [Number(first), Number(last ?? first)],
    );
    const text = line
      .slice(marked?.[0].length ?? 0, label?.index)
      .replace(/\s+/g, ' ')
      .trim();
    const row: Row = { mark, text };
    if (cited.length > 0) row.lines = cited;
    const same = words(text).join(' ');
    const at = item
      ? Number(item[1]) - 1
      : label
        ? -1
        : agenda.findIndex((item) => words(item.text).join(' ') === same);
    if (agenda[at]) row.agenda = at;
    rows.push(row);
  }
  return rows;
}

/** The items above an item, and the item itself, as indexes. */
function pathTo(items: AgendaItem[], at: number): number[] {
  const path = [at];
  for (let i = at - 1; i >= 0; i -= 1) {
    if (items[i]!.level < items[path[0]!]!.level) path.unshift(i);
  }
  return path;
}

interface Node {
  text: string;
  note?: Extract<NotesLine, { kind: 'note' }>;
  below: Node[];
}

function noteOf(
  { text, lines: cite }: Row,
  lines: TranscriptLine[],
  part: NotesPart,
  people: Map<string, string>,
): Node['note'] | null {
  const inPart = ([first, last]: [number, number]) =>
    first >= part.firstLine && last <= part.lastLine && last >= first;
  if (!cite!.every(inPart)) return null;
  const [firstLine, lastLine] = cite![0]!;
  const cited = cite!.flatMap(([first, last]) => lines.slice(first - 1, last));
  if (text.length > MAX_NOTE_CHARS) return null;
  return {
    kind: 'note',
    level: 0,
    text,
    firstLine,
    lastLine,
    startSec: lines[firstLine - 1]!.startSec,
    missing: missingFrom(text, lines, cited, people),
  };
}

const UNITS =
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(
    ' ',
  );
const TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');

/** "12.50" and "12.5" are one number. */
const sameNumber = (number: string) =>
  number
    .replace(/,/g, '')
    .replace(/(\.\d*?)0+$/, '$1')
    .replace(/\.$/, '');

/**
 * Every number in the text as digits: "two hundred and fifty" is 250, "twelve point five" 12.5 and "twelve
 * fifty" also 12.50. The words of a longer number count on their own too.
 */
function numbersIn(text: string): Set<string> {
  const out = new Set((text.match(/\d+(?:[.,]\d+)*/g) ?? []).map(sameNumber));
  let thousands = 0;
  let rest = 0;
  let open = false;
  let previous: number | null = null;
  const close = () => {
    if (open) out.add(String(thousands + rest));
    previous = open ? thousands + rest : null;
    thousands = rest = 0;
    open = false;
  };
  const all = words(text.replace(/-/g, ' '));
  all.forEach((word, i) => {
    const unit = UNITS.indexOf(word);
    const ten = TENS.indexOf(word);
    const value = ten >= 0 ? (ten + 2) * 10 : unit;
    if (value >= 0) {
      out.add(String(value));
      const fits = value < 10 ? rest % 10 === 0 && rest % 100 !== 10 : rest % 100 === 0;
      const joins = open && value > 0 && fits && (rest > 0 || thousands > 0);
      if (!joins) close();
      if (!joins && previous !== null && value >= 10) out.add(sameNumber(`${previous}.${value}`));
      rest += value;
      open = true;
    } else if (word === 'hundred' && rest < 100) {
      rest = (rest || 1) * 100;
      open = true;
    } else if (word === 'thousand' && thousands === 0) {
      thousands = (rest || 1) * 1000;
      rest = 0;
      open = true;
    } else if (word === 'point' && open) {
      const digits = all.slice(i + 1).map((next) => UNITS.indexOf(next));
      const end = digits.findIndex((digit) => digit < 0 || digit > 9);
      const decimals = digits.slice(0, end < 0 ? undefined : end).join('');
      if (decimals) out.add(sameNumber(`${thousands + rest}.${decimals}`));
      close();
    } else if (!(word === 'and' && open && rest % 100 === 0)) {
      close();
      previous = null;
    }
  });
  close();
  return out;
}

/** "T.V." and "T_V_" as "TV", the way a note writes it. */
const joinInitials = (text: string) =>
  text.replace(/(?<![\p{L}\d])(?:\p{L}[._]){2,}/gu, (short) => short.replace(/[._]/g, ''));

/**
 * Numbers, plus names: capitalised words that do not start a sentence, and a speaker's name or initials
 * anywhere. A speaker's own label counts as their line containing their name, for "I will do it".
 */
function missingFrom(
  note: string,
  all: TranscriptLine[],
  cited: TranscriptLine[],
  people: Map<string, string>,
): string[] {
  const source = joinInitials(cited.map((line) => `${line.speaker} ${line.text}`).join(' '));
  const sourceWords = new Set(words(source));
  const sourceNumbers = numbersIn(source);
  const speakers = new Set(all.flatMap((line) => words(line.speaker)));
  const missing = new Set<string>();
  const plain = note.replace(/\b\p{Lu}[\p{Lu}\d]*\b/gu, (short) => {
    const person = people.get(short);
    if (person === undefined) return short;
    if (!words(person).some((part) => sourceWords.has(part))) missing.add(short);
    return '.';
  });
  for (const number of plain.match(/\d+(?:[.,]\d+)*/g) ?? []) {
    if (!sourceNumbers.has(sameNumber(number))) missing.add(number);
  }
  for (const match of plain.matchAll(/\p{L}[\p{L}'’]*/gu)) {
    const name = match[0].replace(/['’]s$/, '');
    if (!/^\p{Lu}/u.test(name) || name === 'I') continue;
    const parts = words(name);
    const starts = /(?:^|[.?!:;])[^\p{L}\d]*$/u.test(plain.slice(0, match.index));
    if (starts && !parts.every((part) => speakers.has(part))) continue;
    if (
      !parts.every((part) =>
        [part, `${part}s`, part.replace(/s$/, '')].some((form) => sourceWords.has(form)),
      )
    )
      missing.add(name);
  }
  return [...missing];
}

/** The same point read twice, from the lines two parts share. */
function sameNode(a: Node, b: Node): boolean {
  if (!a.note || !b.note)
    return !a.note && !b.note && a.text.toLowerCase() === b.text.toLowerCase();
  return (
    a.note.firstLine <= b.note.lastLine &&
    b.note.firstLine <= a.note.lastLine &&
    hasNegation(a.text) === hasNegation(b.text) &&
    jaccard(contentTokens(a.text), contentTokens(b.text)) >= SAME_NOTE
  );
}

function merge(into: Node[], more: Node[]): void {
  for (const node of more) {
    const same = into.find((kept) => sameNode(kept, node));
    if (same) merge(same.below, node.below);
    else into.push(node);
  }
}

const firstLineOf = (node: Node): number =>
  Math.min(node.note?.firstLine ?? Infinity, ...node.below.map(firstLineOf));

/** Drops titles with no notes below them, and puts the rest in the order they were said. */
function tidy(nodes: Node[]): { kept: Node[]; dropped: number } {
  let dropped = 0;
  const kept: Node[] = [];
  for (const node of nodes) {
    const below = tidy(node.below);
    dropped += below.dropped;
    if (node.note || below.kept.length > 0) kept.push({ ...node, below: below.kept });
    else dropped += 1;
  }
  return { kept: kept.sort((a, b) => firstLineOf(a) - firstLineOf(b)), dropped };
}

/** Notes go four levels deep: a number, a bullet, a circle and a dash. */
const DEEPEST = 3;

function flatten(nodes: Node[], level: number): NotesLine[] {
  const at = Math.min(level, DEEPEST);
  return nodes.flatMap(({ text, note, below }) => [
    note ? { ...note, level: at } : { kind: 'topic' as const, level: at, text },
    ...flatten(below, level + 1),
  ]);
}

/** `replies[i]` answers `parts[i]`; both must come from this transcript and layout. */
export function readNotesReplies(
  transcript: Transcript,
  layout: NotesLayout,
  parts: NotesPart[],
  replies: string[],
): RepliesResult {
  const { items, ownTopics } = outlineOf(layout);
  const people = new Map(
    [...initialsOf(transcript.lines.map((line) => line.speaker))].map(([name, short]) => [
      short,
      name,
    ]),
  );
  const open = items.findIndex(({ section }) => section === 'open');
  const under: Node[][] = items.map(() => []);
  /** Numbered items that the AI chose. */
  const own: Node[] = [];
  let skipped = 0;
  for (const [index, part] of parts.entries()) {
    const rows = rowsOf(replies[index] ?? '', items);
    if (!rows.some((row) => row.lines || row.agenda !== undefined))
      return { ok: false, part: part.part, reason: 'unreadable' };
    const found: Node[][] = items.map(() => []);
    const ownFound: Node[] = [];
    const loose = ownTopics ? ownFound : (found[open] ?? found.at(-1)!);
    let above: { mark: number; below: Node[] }[] = [];
    let notes = 0;
    for (const row of rows) {
      if (row.agenda !== undefined) {
        above = pathTo(items, row.agenda).map((i) => ({ mark: items[i]!.level, below: found[i]! }));
        continue;
      }
      while (above.length > 1 && above.at(-1)!.mark >= row.mark) above.pop();
      // One word with lines after it is a title, not a note.
      const cites = row.lines !== undefined && words(row.text).length >= MIN_NOTE_WORDS;
      const note = cites ? noteOf(row, transcript.lines, part, people) : undefined;
      if (note === null || row.text === '') {
        skipped += 1;
        // What is below a line that cannot be used belongs to the line above it, not to its neighbour.
        above.push({ mark: row.mark, below: above.at(-1)?.below ?? loose });
        continue;
      }
      if (note) notes += 1;
      const node: Node = { text: row.text, below: [], ...(note && { note }) };
      if (row.mark === 0 && !note) {
        above = [{ mark: -1, below: loose }];
      }
      (above.at(-1)?.below ?? loose).push(node);
      above.push({ mark: row.mark, below: node.below });
    }
    if (notes === 0 && rows.some((row) => row.lines))
      return { ok: false, part: part.part, reason: 'nothingUsable' };
    found.forEach((nodes, i) => merge(under[i]!, nodes));
    merge(own, ownFound);
  }
  const section = (nodes: Node[], level: number): NotesLine[] => {
    const { kept, dropped } = tidy(nodes);
    skipped += dropped;
    return flatten(kept, level);
  };
  /** An item, then the agenda's items below it, then the notes on the item itself. */
  const itemLines = (at: number): NotesLine[] => {
    const { level, text } = items[at]!;
    const below = items.flatMap((_, i) => (pathTo(items, i).at(-2) === at ? itemLines(i) : []));
    return [{ kind: 'agenda', level, text }, ...below, ...section(under[at]!, level + 1)];
  };
  const lines = [
    ...section(own, 0),
    ...items.flatMap((_, i) => (pathTo(items, i).length === 1 ? itemLines(i) : [])),
  ];
  return { ok: true, lines, skipped };
}
