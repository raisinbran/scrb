/**
 * Writes a seed recording for one meeting: a saved extraction's answers minus
 * the excluded passes. Needs no model.
 *
 * Usage:
 *   node dist/eval/seed.js <fixtures_dir> <saved_recording.json> <meeting> <seed_out.json>
 *     [--section-chars N] [--coverage-chars N] [--exclude coverage-settled]
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { seedRecording } from './cache-control.js';
import { parseTranscript } from './fixture.js';
import type { Recording } from './record.js';

function value(args: string[], name: string): string | undefined {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
}

async function main(): Promise<void> {
  const [fixtures, saved, meeting, out, ...rest] = process.argv.slice(2);
  if (!fixtures || !saved || !meeting || !out)
    throw new Error(
      'usage: seed.js <fixtures_dir> <saved_recording.json> <meeting> <seed_out.json>',
    );
  if (existsSync(out)) throw new Error(`${out} exists; a seed is never overwritten`);
  const transcript = parseTranscript(
    readFileSync(join(fixtures, `${meeting}.transcript.txt`), 'utf8'),
  );
  const recording = JSON.parse(readFileSync(saved, 'utf8')) as Recording;
  const exclude = (value(rest, '--exclude') ?? 'coverage-settled').split(',');
  const result = await seedRecording(transcript, recording, exclude, {
    sectionChars: Number(value(rest, '--section-chars') ?? 16000),
    coverageChars: Number(value(rest, '--coverage-chars') ?? 8000),
  });
  writeFileSync(out, JSON.stringify(result.seed));
  const unused = Object.keys(recording).length - Object.keys(result.seed).length;
  console.log(
    JSON.stringify({ meeting, kept: result.kept, excluded: result.excluded, notInSeed: unused }),
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
