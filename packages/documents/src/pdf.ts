import { POINTS_PER_SPACE, rowsText } from './rows.ts';

const MAX_PAGES = 200;

interface Piece {
  x: number;
  end: number;
  y: number;
  size: number;
  text: string;
}

interface Line {
  x: number;
  /** Where the words start, after a list mark. */
  textX: number;
  end: number;
  /** Width of the first word, to tell a wrapped line from a new one. */
  firstWord: number;
  marked: boolean;
  text: string;
}

const MARK = /^(?:[•·▪○◦\uf0b7\uf0a7*–—-]|o|\(?(?:\d+(?:\.\d+)*|[A-Za-z]|[ivx]+)[.)])(?=\s|$)/;

const PAGE_NUMBER = /^page \d+(?: of \d+)?$/i;

/** pdf.js makes one of these when it loads, though reading text never uses it. */
class NoMatrix {}

async function loadPdf() {
  const scope = globalThis as { DOMMatrix?: unknown; pdfjsWorker?: unknown };
  scope.DOMMatrix ??= NoMatrix;
  // pdf.js then parses in this thread and never looks for a worker file.
  // @ts-expect-error: pdf.js publishes no types for this file.
  scope.pdfjsWorker ??= await import('pdfjs-dist/legacy/build/pdf.worker.mjs');
  return import('pdfjs-dist/legacy/build/pdf.mjs');
}

function toLines(pieces: Piece[]): Line[] {
  const rows: Piece[][] = [];
  for (const piece of pieces.toSorted((a, b) => b.y - a.y || a.x - b.x)) {
    const row = rows.at(-1);
    if (row && Math.abs(row[0]!.y - piece.y) < Math.max(row[0]!.size, piece.size) / 2)
      row.push(piece);
    else rows.push([piece]);
  }
  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x);
    let text = '';
    const starts: { at: number; x: number }[] = [];
    row.forEach((piece, i) => {
      const before = row[i - 1];
      if (before && piece.x - before.end > piece.size * 0.15 && !/\s$/.test(text)) text += ' ';
      starts.push({ at: text.length, x: piece.x });
      text += piece.text;
    });
    const first = row[0]!;
    const width = (first.end - first.x) / first.text.length;
    const mark = MARK.exec(text)?.[0] ?? '';
    const wordsAt = mark ? mark.length + /^\s*/.exec(text.slice(mark.length))![0].length : 0;
    const start = starts.findLast(({ at }) => at <= wordsAt)!;
    return {
      x: first.x,
      textX: start.x + (wordsAt - start.at) * width,
      end: Math.max(...row.map(({ end }) => end)),
      firstWord: /^\S*/.exec(text)![0].length * width,
      marked: mark !== '',
      text: text.replace(/\s+/g, ' ').trim(),
    };
  });
}

/** A PDF has only placed words, so lines, wrapped lines and indentation are worked out from positions. */
export async function pdfText(bytes: Uint8Array): Promise<string> {
  const { getDocument } = await loadPdf();
  const task = getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, verbosity: 0 });
  try {
    const pdf = await task.promise;
    if (pdf.numPages > MAX_PAGES) throw new Error('document too large');
    const lines: Line[] = [];
    for (let number = 1; number <= pdf.numPages; number += 1) {
      const page = await pdf.getPage(number);
      const { items } = await page.getTextContent();
      const pieces = items.flatMap((item): Piece[] => {
        if (!('str' in item) || !item.str.trim()) return [];
        const [, , skew, scale, x, y] = item.transform as number[];
        const lead = item.str.length - item.str.trimStart().length;
        const text = item.str.trim();
        const start = x! + (lead * item.width) / item.str.length;
        const end = start + (text.length * item.width) / item.str.length;
        return [{ x: start, end, y: y!, size: Math.hypot(skew!, scale!), text }];
      });
      lines.push(...toLines(pieces).filter(({ text }) => !PAGE_NUMBER.test(text)));
    }
    const left = Math.min(...lines.map(({ x }) => x));
    const right = Math.max(...lines.map(({ end }) => end));
    const joined: Line[] = [];
    for (const line of lines) {
      const before = joined.at(-1);
      const wraps =
        before &&
        !line.marked &&
        Math.abs(line.x - before.textX) < POINTS_PER_SPACE &&
        before.end + line.firstWord > right - POINTS_PER_SPACE;
      if (wraps) Object.assign(before, { text: `${before.text} ${line.text}`, end: line.end });
      else joined.push({ ...line });
    }
    return rowsText(
      joined.map(({ x, text }) => ({ indent: Math.round((x - left) / POINTS_PER_SPACE), text })),
    );
  } finally {
    await task.destroy();
  }
}
