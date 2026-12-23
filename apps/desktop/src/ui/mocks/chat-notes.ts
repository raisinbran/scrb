import type { ChatNote, NotesPromptPart, TranscriptSegment } from '@scrb/contracts';

const PART_WORDS = 90_000;

/** The mock's stand-in for the backend's splitter: whole segments, no repeated lines, a short message. */
export function notesParts(segments: TranscriptSegment[]): NotesPromptPart[] {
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
    message: `The attached file is a meeting transcript, lines L${first} to L${last}. List the decisions, action items and open points.`,
  }));
}

type Read =
  | { ok: true; items: ChatNote[]; skipped: number }
  | { ok: false; reason: 'unreadable' | 'nothingUsable'; part: number };

const KINDS = { decision: 'decision', action: 'action', tentative: 'open' } as const;

export function readReplies(
  segments: TranscriptSegment[],
  parts: NotesPromptPart[],
  replies: string[],
): Read {
  const items: ChatNote[] = [];
  let skipped = 0;
  for (const [index, { part, firstLine, lastLine }] of parts.entries()) {
    const reply = replies[index] ?? '';
    let rows: { kind?: string; lines?: string; claim?: string }[];
    try {
      const body = reply.slice(reply.indexOf('{'), reply.lastIndexOf('}') + 1);
      ({ claims: rows } = JSON.parse(body) as { claims: typeof rows });
      if (!Array.isArray(rows)) throw new Error('no claims');
    } catch {
      return { ok: false, reason: 'unreadable', part };
    }
    const before = items.length;
    for (const { kind, lines, claim } of rows) {
      const line = Number(/^L(\d+)/.exec(lines ?? '')?.[1] ?? 0);
      const noteKind = KINDS[kind as keyof typeof KINDS];
      if (!noteKind || !claim || line < firstLine || line > lastLine) {
        skipped += 1;
        continue;
      }
      const said = segments[line - 1]!.words.map((word) => word.text).join(' ');
      items.push({
        id: `note-${items.length + 1}`,
        kind: noteKind,
        text: claim,
        sourceMs: segments[line - 1]!.words[0]?.startMs ?? 0,
        missing: (claim.match(/\d+/g) ?? []).filter((number) => !said.includes(number)),
      });
    }
    if (rows.length > 0 && items.length === before) {
      return { ok: false, reason: 'nothingUsable', part };
    }
  }
  return { ok: true, items, skipped };
}
