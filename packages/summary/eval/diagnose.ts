/**
 * Counts what the extra actions and decisions are, from saved extractions. No model, no text:
 * only numbers go to the screen.
 *
 * Usage: node dist/eval/diagnose.js <fixtures_dir> <out_dir> <meeting>...
 *
 * "Lookalike of an earlier item" means earlier in the meeting, not earlier in the pipeline.
 * Each row is a group of output items: how many there are, and how many match some reference
 * sentence under the Gate 6 rule (so "matched" is a lower bound on how many are wanted).
 * A group whose matched share is far under the overall share is the cheap one to cut.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { contentTokens, jaccard } from '../src/text.js';
import type { Extraction, SummaryItem } from '../src/types.js';
import { isNa, matches } from './gate6.js';

const LOOKALIKE = 0.4;

type Group = (item: SummaryItem, earlier: SummaryItem[]) => string[];

const hasLookalike = (item: SummaryItem, earlier: SummaryItem[]): boolean =>
  earlier.some(
    (other) =>
      other.kind === item.kind &&
      jaccard(contentTokens(item.text), contentTokens(other.text)) >= LOOKALIKE,
  );

export const GROUPS: Group[] = [
  (i) => [`${i.kind} / ${i.pass === 'primary' ? 'first pass' : 'coverage pass'}`],
  (i) => ('status' in i ? [`${i.kind} / status ${i.status}`] : []),
  (i) => [`${i.kind} / ${i.alsoAt.length > 0 ? 'raised more than once' : 'raised once'}`],
  (i) => (i.flags.includes('weak_evidence') ? [`${i.kind} / weak evidence`] : []),
  (i) => (i.kind === 'action' && i.owner === 'Not specified' ? ['action / no owner'] : []),
  (i) =>
    'status' in i && i.alsoAt.length > 0
      ? [`${i.kind} / status ${i.status} and raised more than once`]
      : [],
  (i, earlier) =>
    hasLookalike(i, earlier)
      ? [`${i.kind} / lookalike of an earlier item (jaccard >= ${LOOKALIKE})`]
      : [],
];

export interface Tally {
  items: number;
  matched: number;
}

export function diagnose(
  extraction: Extraction,
  reference: string[],
  into: Map<string, Tally> = new Map(),
): Map<string, Tally> {
  const items = [...extraction.actions, ...extraction.decisions].sort(
    (a, b) => a.evidence.timestampSec - b.evidence.timestampSec,
  );
  const bump = (name: string, matched: boolean): void => {
    const row = into.get(name) ?? { items: 0, matched: 0 };
    row.items += 1;
    if (matched) row.matched += 1;
    into.set(name, row);
  };
  items.forEach((item, at) => {
    const matched = reference.some((r) => matches(r, item));
    bump('all actions and decisions', matched);
    for (const group of GROUPS)
      for (const name of group(item, items.slice(0, at))) bump(name, matched);
  });
  return into;
}

function main(): void {
  const [fixtures, out, ...meetings] = process.argv.slice(2);
  if (!fixtures || !out || meetings.length === 0)
    throw new Error('usage: diagnose.js <fixtures> <out> <meeting>...');
  const total = new Map<string, Tally>();
  for (const meeting of meetings) {
    const reference = JSON.parse(
      readFileSync(join(fixtures, `${meeting}.reference.json`), 'utf8'),
    ) as { actions: string[]; decisions: string[] };
    const extraction = JSON.parse(
      readFileSync(join(out, `${meeting}.extraction.json`), 'utf8'),
    ) as Extraction;
    diagnose(
      extraction,
      [...reference.actions, ...reference.decisions].filter((r) => !isNa(r)),
      total,
    );
  }
  const share = (t: Tally): string => `${((100 * t.matched) / t.items).toFixed(0)}%`;
  console.log(`group | items | matched a reference | share`);
  for (const [name, tally] of [...total].sort((a, b) => a[0].localeCompare(b[0])))
    console.log(`${name} | ${tally.items} | ${tally.matched} | ${share(tally)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
