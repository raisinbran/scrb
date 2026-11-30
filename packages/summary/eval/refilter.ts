/**
 * Applies the precision filter to saved extractions, with no model run, and writes
 * filtered copies that gate6.js scores unchanged.
 *
 * Usage: node dist/eval/refilter.js <in_dir> <out_dir> <meeting>... [--settled-only] [--drop-weak]
 *
 * Saved extractions are already deduped, so the result equals a live run with the same flags
 * for scoring: cuts are recorded in `rejected`, conflicts are re-flagged and ids renumbered.
 * Narrative files are not copied.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { refilterExtraction } from '../src/precision.js';
import type { Extraction } from '../src/types.js';

const args = process.argv.slice(2);
const flags = args.filter((a) => a.startsWith('--'));
const [input, output, ...meetings] = args.filter((a) => !a.startsWith('--'));
if (!input || !output || meetings.length === 0)
  throw new Error('usage: refilter.js <in> <out> <meeting>... [--settled-only] [--drop-weak]');
mkdirSync(output, { recursive: true });
for (const meeting of meetings) {
  const extraction = JSON.parse(
    readFileSync(join(input, `${meeting}.extraction.json`), 'utf8'),
  ) as Extraction;
  const options = {
    settledOnly: flags.includes('--settled-only'),
    dropWeakEvidence: flags.includes('--drop-weak'),
  };
  const filtered = refilterExtraction(extraction, options);
  writeFileSync(join(output, `${meeting}.extraction.json`), JSON.stringify(filtered, null, 1));
  console.log(
    `${meeting}: actions ${extraction.actions.length} -> ${filtered.actions.length}, decisions ${extraction.decisions.length} -> ${filtered.decisions.length}`,
  );
}
