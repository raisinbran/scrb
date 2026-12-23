/** One line of a document. `indent` is in spaces. */
export interface Row {
  indent: number;
  text: string;
}

/** Points per space of indentation, so Word's usual half inch gives eight spaces. */
export const POINTS_PER_SPACE = 4.5;

/** A table row whose cells are single lines reads as one line; otherwise the cells follow each other. */
export function joinCells(cells: Row[][]): Row[] {
  const filled = cells
    .map((rows) => rows.filter(({ text }) => text.trim()))
    .filter((c) => c.length);
  if (filled.some((rows) => rows.length > 1)) return filled.flat();
  const [first] = filled;
  if (!first) return [];
  return [{ indent: first[0]!.indent, text: filled.map(([row]) => row!.text.trim()).join(' | ') }];
}

export const rowsText = (rows: Row[]) =>
  rows
    .map(({ indent, text }) => (text.trim() ? ' '.repeat(Math.max(0, indent)) + text.trim() : ''))
    .join('\n');
