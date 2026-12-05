// Usage: tsx decide.mts <dumpDir> <hypDir>. Final-pass defaults (decideSpeakers) on dumps from ../ami_speaker_dump.mts.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { decideSpeakers } from '../../../packages/transcription/src/finalPass.js';
const [dumpDir, hypDir] = process.argv.slice(2) as [string, string];
mkdirSync(hypDir, { recursive: true });
for (const f of readdirSync(dumpDir).filter((n) => n.endsWith('.json'))) {
  const { raw, embedded } = JSON.parse(readFileSync(join(dumpDir, f), 'utf8'));
  const { spans, speakers } = decideSpeakers(raw, embedded);
  writeFileSync(
    join(hypDir, f.replace('.json', '.txt')),
    spans.map((s) => `${s.startMs / 1000} ${s.endMs / 1000} ${s.speakerId}`).join('\n') + '\n',
  );
  writeFileSync(join(hypDir, f.replace('.json', '.speakers.json')), JSON.stringify(speakers));
  console.log(f, 'speakers', speakers.length);
}
