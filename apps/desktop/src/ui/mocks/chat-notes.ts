import type {
  ChatNotesLine,
  NotesLayout,
  NotesPromptPart,
  TranscriptSegment,
} from '@scrb/contracts';

const PART_WORDS = 90_000;

const WANTED = {
  minutes: 'meeting notes under the agenda',
  topics: 'meeting notes under topics',
  decisions: 'decisions, action items and open points',
};

/** The mock's stand-in for the backend's splitter: whole segments, no repeated lines, a short message. */
export function notesParts(
  segments: TranscriptSegment[],
  { format, agenda }: NotesLayout,
): NotesPromptPart[] {
  const chunks: { first: number; last: number; size: number }[] = [];
  segments.forEach((segment, index) => {
    const last = chunks.at(-1);
    if (last && last.size + segment.words.length <= PART_WORDS) {
      last.last = index + 1;
      last.size += segment.words.length;
    } else {
      chunks.push({ first: index + 1, last: index + 1, size: segment.words.length });
    }
  });
  return chunks.map(({ first, last, size }, index) => ({
    part: index + 1,
    total: chunks.length,
    firstLine: first,
    lastLine: last,
    level: size <= 12_000 ? 'instant' : 'medium',
    message: `The attached file is a meeting transcript, lines L${first} to L${last}. Write the ${WANTED[format]}.${format === 'minutes' && agenda.trim() ? `\n\nAgenda:\n${agenda}` : ''}`,
  }));
}

type Read =
  | { ok: true; lines: ChatNotesLine[]; skipped: number }
  | { ok: false; reason: 'unreadable' | 'nothingUsable'; part: number };

const LEVELS = ['1', '•', 'o', '-'];

/** Reads the outline as it stands: no reordering, and no merging of parts. */
export function readReplies(
  segments: TranscriptSegment[],
  parts: NotesPromptPart[],
  replies: string[],
): Read {
  const lines: ChatNotesLine[] = [];
  let skipped = 0;
  for (const [index, { part, firstLine, lastLine }] of parts.entries()) {
    const rows = [
      ...(replies[index] ?? '').matchAll(
        /^ *(\d(?=\d*\.)|[•o-])\S* +(.*?)(?: *\[([AL])(\d+)[^\]]*\])?$/gm,
      ),
    ];
    if (!rows.some((row) => row[3])) return { ok: false, reason: 'unreadable', part };
    let used = 0;
    for (const [, mark, text, label, number] of rows) {
      const segment = label === 'L' ? segments[Number(number) - 1] : undefined;
      if (label === 'L' && (!segment || Number(number) < firstLine || Number(number) > lastLine)) {
        skipped += 1;
        continue;
      }
      if (segment) used += 1;
      const said = segment?.words.map((word) => word.text).join(' ') ?? '';
      lines.push({
        id: `line-${lines.length + 1}`,
        kind: segment ? 'note' : label === 'A' ? 'agenda' : 'topic',
        level: Math.max(0, LEVELS.indexOf(mark!)),
        text: text!,
        sourceMs: segment ? (segment.words[0]?.startMs ?? 0) : null,
        missing: segment
          ? (text!.replace(/^[A-Z\d]+:/, '').match(/\d+/g) ?? []).filter((n) => !said.includes(n))
          : [],
      });
    }
    if (used === 0) return { ok: false, reason: 'nothingUsable', part };
  }
  return { ok: true, lines, skipped };
}

/** Lines below the removed one move up a level. */
export function withoutLine(lines: ChatNotesLine[], id: string): ChatNotesLine[] | null {
  const at = lines.findIndex((line) => line.id === id && line.kind !== 'agenda');
  if (at < 0) return null;
  const { level } = lines[at]!;
  let below = true;
  return lines.flatMap((line, i) => {
    if (i === at) return [];
    if (i > at && line.level <= level) below = false;
    return [i > at && below ? { ...line, level: line.level - 1 } : line];
  });
}

export const initialsOf = (name: string) =>
  (name.match(/[\p{L}\d]+/gu) ?? ['?']).map((word) => word[0]!.toUpperCase()).join('');
