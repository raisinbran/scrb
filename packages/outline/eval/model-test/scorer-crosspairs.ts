import { readFileSync } from 'node:fs';
import { matchPoints, type Embed, type Word } from './match.js';
import { trigramEmbedder } from './validate.js';

/**
 * Near-miss negative test for the scorer on invented claim pairs: each claim is matched, with its own
 * evidence line as the cited span, against its own reference (should credit) and against every reference
 * that differs in role, budget line or amount (must not credit). Counts only.
 * From packages/outline: npx tsx eval/model-test/scorer-crosspairs.ts --embedder minilm --pairs <json>
 */
const arg = (n: string): string | undefined => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
interface P {
  claim: string;
  reference: string;
  evidence: string;
}

async function main(): Promise<void> {
  const embed: Embed =
    arg('embedder') === 'minilm'
      ? await (await import('../embedder.js')).loadEmbedder()
      : trigramEmbedder();
  const pairs: P[] = JSON.parse(readFileSync(arg('pairs')!, 'utf8'));
  const refs = [...new Set(pairs.map((p) => p.reference))];
  const out: unknown[] = [];
  for (const wEmbed of (arg('weights') ?? '0.5,1').split(',').map(Number)) {
    for (
      let t = Number(arg('tau-min') ?? 40);
      t <= Number(arg('tau-max') ?? 90);
      t += Number(arg('step') ?? 2)
    ) {
      const tau = t / 100;
      let right = 0;
      let wrong = 0;
      let wrongTotal = 0;
      for (const p of pairs) {
        const words: Word[] = p.evidence.split(/\s+/).map((w) => ({ text: w, speaker: 'S' }));
        const gens = [{ text: p.claim, cite: { first: 0, last: words.length - 1 } }];
        for (const r of refs) {
          const m = await matchPoints(gens, [r], words, embed, { tau, wEmbed });
          const ok = m.status[0] === 'credited';
          if (r === p.reference) right += ok ? 1 : 0;
          else {
            wrongTotal += 1;
            wrong += ok ? 1 : 0;
          }
        }
      }
      out.push({ wEmbed, tau, right, rightTotal: pairs.length, wrong, wrongTotal });
    }
  }
  console.log(JSON.stringify({ refs: refs.length, out }));
}
void main();
