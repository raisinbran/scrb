/**
 * Applies the precision filter to saved extractions, with no model run, and writes
 * filtered copies that gate6.js scores unchanged.
 *
 * Usage: node dist/eval/refilter.js <in_dir> <out_dir> <meeting>... [--settled-only] [--drop-weak]
 *
 * The filter runs after dedupe in the pipeline, and saved extractions are already deduped,
 * so the result equals a live run with the same flags. Narrative files are not copied.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyPrecision } from '../src/precision.js';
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
  const actions = applyPrecision(extraction.actions, options);
  const decisions = applyPrecision(extraction.decisions, options);
  const filtered: Extraction = { ...extraction, actions: actions.kept, decisions: decisions.kept };
  writeFileSync(join(output, `${meeting}.extraction.json`), JSON.stringify(filtered, null, 1));
  console.log(
    `${meeting}: actions ${extraction.actions.length} -> ${actions.kept.length}, decisions ${extraction.decisions.length} -> ${decisions.kept.length}`,
  );
}
