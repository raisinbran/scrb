import { readFileSync } from 'node:fs';
import { dot, similarity, type Embed } from './match.js';
import { adversarialSuite, generalSuite, split } from './suites.js';
import { runAdversarial, runGeneral, trigramEmbedder } from './validate.js';

/**
 * Model-free scorer sweep on invented suites and invented claim pairs. Prints counts only.
 * From packages/outline:
 *   npx tsx eval/model-test/scorer-sweep.ts --embedder minilm --pairs <json outside repo>
 * pairs: [{claim, reference, credited}] from an invented-meeting run. Never use real data.
 */
const arg = (n: string): string | undefined => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

async function main(): Promise<void> {
  const id = arg('embedder') ?? 'trigram';
  const embed: Embed =
    id === 'minilm' ? await (await import('../embedder.js')).loadEmbedder() : trigramEmbedder();
  const g = split(generalSuite());
  const a = split(adversarialSuite());
  const pairs: { claim: string; reference: string; credited: boolean }[] = arg('pairs')
    ? JSON.parse(readFileSync(arg('pairs')!, 'utf8'))
    : [];
  const vecs = await embed(pairs.flatMap((p) => [p.claim, p.reference]));
  const grid: unknown[] = [];
  for (const wEmbed of (arg('weights') ?? '0.3,0.5,0.65,0.8,1').split(',').map(Number)) {
    const sims = pairs.map((p, i) =>
      similarity(dot(vecs[2 * i]!, vecs[2 * i + 1]!), p.claim, p.reference, wEmbed),
    );
    for (let t = Number(arg('tau-min') ?? 40); t <= 90; t += 1) {
      const tau = t / 100;
      const advT = await runAdversarial(a.tuning, embed, tau, wEmbed);
      const advH = await runAdversarial(a.heldOut, embed, tau, wEmbed);
      const gT = await runGeneral(g.tuning, embed, tau, wEmbed);
      const gH = await runGeneral(g.heldOut, embed, tau, wEmbed);
      grid.push({
        wEmbed,
        tau,
        advTuning: advT.num,
        advHeld: advH.num,
        advDen: advT.den + advH.den,
        contra: gT.contradictionFalseCredit.num + gH.contradictionFalseCredit.num,
        irrel: gT.irrelevantFalseCredit.num + gH.irrelevantFalseCredit.num,
        dupOk:
          gT.duplicatesExactlyOnce.num === gT.duplicatesExactlyOnce.den &&
          gH.duplicatesExactlyOnce.num === gH.duplicatesExactlyOnce.den,
        paraTuning: gT.paraphraseRecall,
        paraHeld: gH.paraphraseRecall,
        pairsPass: sims.filter((s) => s >= tau).length,
        pairsTotal: sims.length,
      });
    }
  }
  console.log(JSON.stringify({ embedder: id, grid }));
}
void main();
