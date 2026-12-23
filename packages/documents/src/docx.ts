import { DOMParser, type Element, type Node } from '@xmldom/xmldom';
import { unzipSync } from 'fflate';
import { joinCells, POINTS_PER_SPACE, rowsText, type Row } from './rows.ts';

const MAX_XML_BYTES = 50_000_000;
const TWIPS_PER_POINT = 20;
const PARTS = ['word/document.xml', 'word/numbering.xml', 'word/styles.xml'];
/** Deleted text, and the second copy Word keeps of a text box. */
const SKIPPED = new Set(['del', 'moveFrom', 'Fallback']);

interface Xml {
  name: string;
  attrs: Record<string, string>;
  children: Xml[];
  text: string;
}

interface Indent {
  left?: number;
  /** Where the first line starts, from `left`. Negative when it hangs. */
  first?: number;
}

interface Level {
  format: string;
  text: string;
  start: number;
  indent: Indent;
  style: string | undefined;
}

interface Style {
  basedOn: string | undefined;
  numId: string | undefined;
  level: number | undefined;
  indent: Indent;
}

const parser = new DOMParser({
  onError: (level, message) => {
    if (level !== 'warning') throw new Error(message);
  },
});

/** Names lose their prefix: `w:p` becomes `p`. */
function toXml(node: Node): Xml {
  const element = node as Element;
  return {
    name: element.localName ?? '',
    attrs: Object.fromEntries(
      Array.from(element.attributes ?? [], (attr) => attr).map((attr) => [
        attr.localName ?? attr.name,
        attr.value,
      ]),
    ),
    children: Array.from(node.childNodes, toXml),
    text: node.nodeValue ?? '',
  };
}

const child = (node: Xml | undefined, ...path: string[]): Xml | undefined =>
  path.reduce<Xml | undefined>((at, name) => at?.children.find((c) => c.name === name), node);
const valueOf = (node: Xml | undefined, ...path: string[]) => child(node, ...path)?.attrs['val'];
const numberOf = (value: string | undefined) => {
  const number = Number(value);
  return value === undefined || !Number.isFinite(number) ? undefined : number;
};

function indentOf(properties: Xml | undefined): Indent {
  const attrs = child(properties, 'ind')?.attrs;
  if (!attrs) return {};
  const left = numberOf(attrs['left'] ?? attrs['start']);
  const hanging = numberOf(attrs['hanging']);
  const first = hanging === undefined ? numberOf(attrs['firstLine']) : -hanging;
  return { ...(left === undefined ? {} : { left }), ...(first === undefined ? {} : { first }) };
}

function roman(value: number): string {
  const steps: [number, string][] = [
    [100, 'c'],
    [90, 'xc'],
    [50, 'l'],
    [40, 'xl'],
    [10, 'x'],
    [9, 'ix'],
    [5, 'v'],
    [4, 'iv'],
    [1, 'i'],
  ];
  let left = Math.min(value, 399);
  let out = '';
  for (const [size, letters] of steps) for (; left >= size; left -= size) out += letters;
  return out;
}

// Word repeats the letter after z: aa, bb, cc. Spreadsheet columns go aa, ab, ac.
const letter = (value: number) =>
  String.fromCharCode(97 + ((value - 1) % 26)).repeat(
    Math.min(1 + Math.floor((value - 1) / 26), 5),
  );

function counted(value: number, format: string): string {
  if (format === 'lowerLetter' && value > 0) return letter(value);
  if (format === 'upperLetter' && value > 0) return letter(value).toUpperCase();
  if (format === 'lowerRoman') return roman(value);
  if (format === 'upperRoman') return roman(value).toUpperCase();
  return String(value);
}

/**
 * Word's list definitions, and the running count of each. Lists that share a definition share
 * one count, so the second continues the first unless it says where to restart.
 */
class Numbering {
  private readonly lists = new Map<
    string,
    { id: string; levels: Map<number, Level>; restarts: Set<number> }
  >();
  private readonly counts = new Map<string, number[]>();

  constructor(root: Xml | undefined) {
    const shared = new Map<string, Map<number, Level>>();
    for (const node of root?.children ?? []) {
      if (node.name === 'abstractNum')
        shared.set(node.attrs['abstractNumId'] ?? '', this.levelsOf(node));
    }
    for (const node of root?.children ?? []) {
      if (node.name !== 'num') continue;
      const id = valueOf(node, 'abstractNumId') ?? '';
      const levels = new Map(shared.get(id));
      const restarts = new Set<number>();
      for (const change of node.children.filter(({ name }) => name === 'lvlOverride')) {
        const index = Number(change.attrs['ilvl']);
        for (const [i, level] of this.levelsOf(change)) levels.set(i, level);
        const start = numberOf(valueOf(change, 'startOverride'));
        const level = levels.get(index);
        if (level && start !== undefined) {
          levels.set(index, { ...level, start });
          restarts.add(index);
        }
      }
      this.lists.set(node.attrs['numId'] ?? '', { id, levels, restarts });
    }
  }

  private levelsOf(node: Xml): Map<number, Level> {
    return new Map(
      node.children
        .filter(({ name }) => name === 'lvl')
        .map((level) => [
          Number(level.attrs['ilvl']),
          {
            format: valueOf(level, 'numFmt') ?? 'decimal',
            text: valueOf(level, 'lvlText') ?? '',
            start: numberOf(valueOf(level, 'start')) ?? 1,
            indent: indentOf(child(level, 'pPr')),
            style: valueOf(level, 'pStyle'),
          },
        ]),
    );
  }

  /** The level that a heading style numbers. */
  levelOfStyle(numId: string, style: string): number {
    const levels = this.lists.get(numId)?.levels ?? [];
    return [...levels].find(([, level]) => level.style === style)?.[0] ?? 0;
  }

  /** Counts one item, and returns its mark and where its level sits. */
  next(numId: string, index: number): { mark: string; indent: Indent } | null {
    const list = this.lists.get(numId);
    const level = list?.levels.get(index);
    if (!list || !level) return null;
    const counts = (this.counts.get(list.id) ?? []).slice(0, index + 1);
    // A restart applies to the list's first item at that level only.
    if (list.restarts.delete(index)) delete counts[index];
    for (let i = 0; i <= index; i += 1)
      counts[i] ??= (list.levels.get(i)?.start ?? 1) - +(i === index);
    counts[index]! += 1;
    this.counts.set(list.id, counts);
    if (level.format === 'none') return { mark: '', indent: level.indent };
    if (level.format === 'bullet')
      return { mark: /^[o–-]$/.test(level.text) ? level.text : '•', indent: level.indent };
    const mark = level.text.replace(/%(\d)/g, (_, digit: string) => {
      const at = Number(digit) - 1;
      return counted(counts[at] ?? 1, list.levels.get(at)?.format ?? 'decimal');
    });
    return { mark, indent: level.indent };
  }
}

export function docxText(bytes: Uint8Array): string {
  const files = unzipSync(bytes, {
    filter: ({ name, originalSize }) => {
      if (!PARTS.includes(name)) return false;
      if (originalSize > MAX_XML_BYTES) throw new Error('document too large');
      return true;
    },
  });
  const load = (name: string, root: string) => {
    const file = files[name];
    if (!file) return undefined;
    const node = parser.parseFromString(new TextDecoder().decode(file), 'text/xml').documentElement;
    return node?.localName === root ? toXml(node) : undefined;
  };
  const body = child(load('word/document.xml', 'document'), 'body');
  if (!body) throw new Error('not a Word document');
  const numbering = new Numbering(load('word/numbering.xml', 'numbering'));

  const styles = new Map<string, Style>();
  let normal = '';
  for (const node of load('word/styles.xml', 'styles')?.children ?? []) {
    if (node.name !== 'style' || node.attrs['type'] !== 'paragraph') continue;
    const id = node.attrs['styleId'] ?? '';
    if (/^(1|true|on)$/.test(node.attrs['default'] ?? '')) normal = id;
    const properties = child(node, 'pPr');
    styles.set(id, {
      basedOn: valueOf(node, 'basedOn'),
      numId: valueOf(properties, 'numPr', 'numId'),
      level: numberOf(valueOf(properties, 'numPr', 'ilvl')),
      indent: indentOf(properties),
    });
  }
  /** The style and the ones it builds on, nearest first. */
  const chain = (id: string) => {
    const out: [string, Style][] = [];
    for (let at: string | undefined = id; at !== undefined && out.length < 20;) {
      const style = styles.get(at);
      if (!style) break;
      out.push([at, style]);
      at = style.basedOn;
    }
    return out;
  };

  const paragraph = (node: Xml): Row[] => {
    const nested: Row[] = [];
    let text = '';
    const collect = (at: Xml) => {
      if (SKIPPED.has(at.name)) return;
      if (at.name === 'txbxContent') nested.push(...blocks(at));
      else if (at.name === 't') text += at.children.map((part) => part.text).join('');
      else if (at.name === 'tab') text += '\t';
      else if (at.name === 'br' || at.name === 'cr') text += '\n';
      else if (at.name === 'noBreakHyphen') text += '-';
      else if (at.name !== 'pPr') at.children.forEach(collect);
    };
    node.children.forEach(collect);
    if (!text.trim()) return nested;

    const properties = child(node, 'pPr');
    const inherited = chain(valueOf(properties, 'pStyle') ?? normal);
    const fromStyle = inherited.find(([, style]) => style.numId !== undefined);
    const numId = valueOf(properties, 'numPr', 'numId') ?? fromStyle?.[1].numId;
    const index =
      numberOf(valueOf(properties, 'numPr', 'ilvl')) ??
      fromStyle?.[1].level ??
      (numId && fromStyle ? numbering.levelOfStyle(numId, fromStyle[0]) : 0);
    const item = numId && numId !== '0' ? numbering.next(numId, index) : null;
    const indents = [
      indentOf(properties),
      item?.indent ?? {},
      ...inherited.map(([, s]) => s.indent),
    ];
    const pick = (key: keyof Indent) => indents.find((indent) => indent[key] !== undefined)?.[key];
    const twips = (pick('left') ?? 0) + (pick('first') ?? 0);
    const indent = Math.round(twips / TWIPS_PER_POINT / POINTS_PER_SPACE);
    const mark = item?.mark ? `${item.mark} ` : '';
    const tabs = /^\t*/.exec(text)![0].length;
    const [first, ...rest] = text.split('\n');
    return [
      { indent: indent + tabs * 4, text: mark + first!.trim() },
      ...rest.map((line) => ({ indent: indent + mark.length, text: line })),
      ...nested,
    ];
  };

  const blocks = (parent: Xml): Row[] =>
    parent.children.flatMap((node) => {
      if (SKIPPED.has(node.name)) return [];
      if (node.name === 'p') return paragraph(node);
      if (node.name === 'tr')
        return joinCells(node.children.filter(({ name }) => name === 'tc').map(blocks));
      return blocks(node);
    });

  return rowsText(blocks(body));
}
