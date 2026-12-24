/** The agenda the notes are written under, and the initials the notes use for people. */
import { words } from './text.js';

/** 0 is a numbered item, 1 a bullet, 2 a circle. Notes go below, down to level 3. */
export interface AgendaItem {
  level: number;
  text: string;
  /** Tasks go under `actions`, and topics that fit nowhere else under `open`. */
  section?: 'actions' | 'open';
}

export const MAX_AGENDA_ITEMS = 200;
const DEEPEST = 2;

const MARKS: [RegExp, (mark: string) => string][] = [
  [/^(\d+(?:\.\d+)*)[.)]?\s+/, (mark) => `number${mark.split('.').length}`],
  [/^\(?([A-Za-z]|[ivx]+)[.)]\s+/, () => 'letter'],
  [/^([•·▪*+\uf0b7])\s*/, () => 'bullet'],
  [/^([o○◦])\s+/, () => 'circle'],
  [/^([-–—])\s+/, () => 'dash'],
];

function readLine(raw: string): { indent: number; mark: string; text: string } {
  const indent = /^\s*/.exec(raw)![0].replace(/\t/g, '    ').length;
  const text = raw.trim();
  for (const [pattern, name] of MARKS) {
    const found = pattern.exec(text);
    if (found) return { indent, mark: name(found[1]!), text: text.slice(found[0].length).trim() };
  }
  return { indent, mark: 'plain', text };
}

/**
 * Reads a pasted agenda in its own words. Levels come from indentation, and from the marks where a paste
 * lost its indentation. An unnumbered line above the first numbered one is an introduction, not an item.
 */
export function readAgenda(pasted: string): AgendaItem[] {
  const all = pasted
    .split(/\r?\n/)
    .map(readLine)
    .filter(({ text }) => text !== '');
  const firstNumber = all.findIndex(({ mark }) => mark.startsWith('number'));
  const lines = all.filter(({ mark }, i) => i >= firstNumber || mark !== 'plain');
  const above: { indent: number; mark: string }[] = [];
  return lines.slice(0, MAX_AGENDA_ITEMS).map(({ indent, mark, text }) => {
    while (above.length > 0 && above.at(-1)!.indent > indent) above.pop();
    const sibling = above.findIndex((line) => line.indent === indent && line.mark === mark);
    if (sibling >= 0) above.length = sibling;
    above.push({ indent, mark });
    return { level: Math.min(above.length - 1, DEEPEST), text };
  });
}

const sameText = (a: string, b: string) => words(a).join(' ') === words(b).join(' ');

/** The agenda with its Action Items and Open Discussion, added at the end where the agenda has none. */
export function withClosingSections(agenda: AgendaItem[]): AgendaItem[] {
  const named = (title: string) => (item: AgendaItem) =>
    item.level === 0 && sameText(item.text, title);
  const out = agenda.map((item): AgendaItem => {
    if (named('Action Items')(item)) return { ...item, section: 'actions' };
    if (named('Open Discussion')(item)) return { ...item, section: 'open' };
    return item;
  });
  if (!out.some(({ section }) => section === 'open'))
    out.push({ level: 0, text: 'Open Discussion', section: 'open' });
  if (!out.some(({ section }) => section === 'actions')) {
    out.splice(
      out.findIndex(({ section }) => section === 'open'),
      0,
      { level: 0, text: 'Action Items', section: 'actions' },
    );
  }
  return out;
}

/** Initials for each name, in order; people who share initials get a number. */
export function initialsOf(names: string[]): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<string>();
  for (const name of new Set(names)) {
    const parts = name.match(/[\p{L}\p{N}]+/gu) ?? ['?'];
    const first = parts[0]!;
    const base = (
      parts.length > 1 ? first[0]! + parts.at(-1)!.replace(/^(\p{L}).*/u, '$1') : first.slice(0, 2)
    ).toUpperCase();
    let initials = base;
    for (let n = 2; used.has(initials); n += 1) initials = `${base}${n}`;
    used.add(initials);
    out.set(name, initials);
  }
  return out;
}
