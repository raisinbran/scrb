import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AgendaMeeting, RefFact } from './agenda.js';
import { loadMeetingWords } from '../ami.js';

/**
 * AMI meetings as agenda meetings. AMI has no agenda-and-notes gold, so the agenda below is invented;
 * decisions use manual word pointers and actions use abstractive annotations.
 * Dev-only. AMI stays outside git (see scripts/dev-assets.sh ami).
 */
export const AMI_AGENDA = [
  '1. Opening and introductions',
  '2. Finance and market',
  '3. Design and functions',
  '4. Next steps',
].join('\n');

const FINANCE = /\b(price|selling|sell|sold|cost|profit|euro|market|financ)/i;

function sentences(xml: string, tag: string): string[] {
  const m = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`).exec(xml);
  if (!m) return [];
  return [...m[1]!.matchAll(/<sentence[^>]*>([\s\S]*?)<\/sentence>/g)]
    .flatMap((s) => s[1]!.split(/\n-?/))
    .map((s) =>
      s
        .replace(/<[^>]+>/g, '')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter(Boolean);
}

export function loadAmiAgenda(dir: string, id: string): AgendaMeeting | null {
  const m = loadMeetingWords(dir, id);
  if (m.words.length === 0) return null;
  const idx = m.words.map((w, i) => ({ w, s: m.wordKeys[i]!.speaker, i, key: m.wordKeys[i]! }));
  idx.sort((a, b) => a.w.startMs - b.w.startMs || a.i - b.i);
  const lines: { speaker: string; text: string }[] = [];
  const lineByWord = new Map<string, number>();
  let cur: { speaker: string; words: string[]; end: number; keys: string[] } | null = null;
  const flush = (): void => {
    if (!cur) return;
    lines.push({ speaker: cur.speaker, text: cur.words.join(' ') });
    for (const key of cur.keys) lineByWord.set(key, lines.length);
  };
  for (const { w, s, key } of idx) {
    if (!cur || cur.speaker !== s || w.startMs - cur.end > 1500 || cur.words.length >= 40) {
      flush();
      cur = { speaker: s, words: [], end: w.endMs, keys: [] };
    }
    cur.words.push(w.text);
    cur.keys.push(`${key.speaker}:${key.index}`);
    cur.end = w.endMs;
  }
  flush();
  const xml = readFileSync(join(dir, 'abstractive', `${id}.abssumm.xml`), 'latin1');
  const decisionXml = readFileSync(join(dir, 'decision', 'manual', `${id}.decision.xml`), 'latin1');
  const decisions: RefFact[] = [
    ...decisionXml.matchAll(/<decision\b[^>]*>([\s\S]*?)<\/decision>/g),
  ].map(([, body]) => {
    const evidence = new Set<number>();
    for (const match of body!.matchAll(
      /href="[^"]*\.([A-Z])\.words\.xml#id\([^)]*words(\d+)\)(?:\.\.id\([^)]*words(\d+)\))?"/g,
    )) {
      const speaker = match[1]!;
      const first = Number(match[2]);
      const last = Number(match[3] ?? match[2]);
      for (let word = first; word <= last; word += 1) {
        const line = lineByWord.get(`${speaker}:${word}`);
        if (line !== undefined) evidence.add(line);
      }
    }
    const evidenceLines = [...evidence].sort((a, b) => a - b);
    const text = evidenceLines.map((line) => lines[line - 1]!.text).join(' ');
    return {
      topic: FINANCE.test(text) ? 'o2' : 'o3',
      kind: 'decision',
      text,
      evidenceLines,
    };
  });
  const facts: RefFact[] = [
    ...decisions.filter((fact) => fact.evidenceLines?.length),
    ...sentences(xml, 'actions').map((text): RefFact => ({ topic: 'o4', kind: 'action', text })),
  ];
  return {
    agenda: AMI_AGENDA,
    outline: [
      'Opening and introductions',
      'Finance and market',
      'Design and functions',
      'Next steps',
    ],
    reference: [],
    lines,
    facts,
  };
}
