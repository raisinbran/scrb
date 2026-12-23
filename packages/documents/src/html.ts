import { parse, type DefaultTreeAdapterTypes } from 'parse5';
import { joinCells, POINTS_PER_SPACE, rowsText, type Row } from './rows.ts';

type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;

const HIDDEN = new Set(['head', 'script', 'style', 'template', 'noscript', 'title']);
const BLOCKS = new Set(
  'address article aside blockquote center dd div dl dt fieldset figure footer form h1 h2 h3 h4 h5 h6 header hr li main nav ol p pre section table tr ul'.split(
    ' ',
  ),
);
const POINTS: Record<string, number> = { pt: 1, px: 0.75, in: 72, cm: 28.35, mm: 2.835 };
const LIST_INDENT = 4;

const attribute = (node: Element, name: string) =>
  node.attrs.find((attr) => attr.name === name)?.value;

/** Outlook and Word write list levels as left margins on ordinary paragraphs. */
function marginOf(node: Element): number {
  const style = attribute(node, 'style') ?? '';
  const [, value, unit] = /margin-left:\s*([\d.]+)(pt|px|in|cm|mm)/i.exec(style) ?? [];
  return value ? Math.round((Number(value) * POINTS[unit!.toLowerCase()]!) / POINTS_PER_SPACE) : 0;
}

interface Place {
  indent: number;
  /** Null in an unordered list. */
  number: number | null;
}

export function htmlText(html: string): string {
  const read = (root: Node[], start: Place): Row[] => {
    const rows: Row[] = [];
    let line = '';
    let mark = '';
    const end = (indent: number) => {
      const text = line.replace(/[\s\u00a0]+/g, ' ').trim();
      if (text) {
        rows.push({ indent, text: mark + text });
        mark = '';
      }
      line = '';
    };
    const visit = (node: Node, place: Place) => {
      if ('value' in node) line += node.value;
      if (!('tagName' in node) || HIDDEN.has(node.tagName)) return;
      const { tagName, childNodes } = node;
      if (tagName === 'br') return end(place.indent);
      const block = BLOCKS.has(tagName);
      if (block) end(place.indent);
      if (tagName === 'tr') {
        const cells = childNodes.filter((cell) => 'tagName' in cell);
        rows.push(...joinCells(cells.map((cell) => read([cell], place))));
        return;
      }
      let inside = place;
      if (tagName === 'ol' || tagName === 'ul') {
        const first = Number(attribute(node, 'start') ?? 1);
        inside = {
          indent: place.indent + LIST_INDENT,
          number: tagName === 'ol' ? (Number.isInteger(first) ? first : 1) : null,
        };
      } else if (tagName === 'li') {
        mark = place.number === null ? '• ' : `${place.number}. `;
        if (place.number !== null) place.number += 1;
      } else if (block) {
        inside = { ...place, indent: place.indent + marginOf(node) };
      }
      for (const child of childNodes) visit(child, inside);
      if (block) end(inside.indent);
      if (tagName === 'li') mark = '';
    };
    for (const node of root) visit(node, start);
    end(start.indent);
    return rows;
  };
  const rows = read(parse(html).childNodes, { indent: 0, number: null });
  const left = Math.min(...rows.map(({ indent }) => indent));
  return rowsText(rows.map((row) => ({ ...row, indent: row.indent - left })));
}
