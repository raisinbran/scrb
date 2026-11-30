import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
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
export interface CrossPair {
  claim: string;
  reference: string;
  evidence: string;
}

/** Throws unless `x` is a non-empty array of {claim, reference, evidence} non-empty strings. */
export function checkPairs(x: unknown): CrossPair[] {
  if (!Array.isArray(x) || x.length === 0)
    throw new Error('--pairs must be a non-empty JSON array');
  x.forEach((p: unknown, i) => {
    const o = p as Record<string, unknown> | null;
    for (const k of ['claim', 'reference', 'evidence'])
      if (typeof o?.[k] !== 'string' || (o[k] as string).trim() === '')
        throw new Error(`pair ${i}: ${k} must be a non-empty string`);
  });
  return x as CrossPair[];
}

/** Throws on a grid that is empty, non-finite or would never end. Tau bounds are percentages. */
export function checkGrid(g: {
  weights: number[];
  tauMin: number;
  tauMax: number;
  step: number;
}): void {
  if (g.weights.length === 0 || g.weights.some((w) => !Number.isFinite(w) || w < 0 || w > 1))
    throw new Error('--weights must be numbers from 0 to 1');
  if (![g.tauMin, g.tauMax].every((t) => Number.isFinite(t) && t >= 0 && t <= 100))
    throw new Error('--tau-min and --tau-max must be from 0 to 100');
  if (g.tauMin > g.tauMax) throw new Error('--tau-min is above --tau-max');
  if (!Number.isFinite(g.step) || g.step <= 0) throw new Error('--step must be above 0');
}

async function main(): Promise<void> {
  const file = arg('pairs');
  if (!file) throw new Error('--pairs <json> is required');
  const pairs = checkPairs(JSON.parse(readFileSync(file, 'utf8')));
  const grid = {
    weights: (arg('weights') ?? '0.5,1').split(',').map(Number),
    tauMin: Number(arg('tau-min') ?? 40),
    tauMax: Number(arg('tau-max') ?? 90),
    step: Number(arg('step') ?? 2),
  };
  checkGrid(grid);
  const embed: Embed =
    arg('embedder') === 'minilm'
      ? await (await import('../embedder.js')).loadEmbedder()
      : trigramEmbedder();
  const refs = [...new Set(pairs.map((p) => p.reference))];
  const out: unknown[] = [];
  for (const wEmbed of grid.weights) {
    for (let t = grid.tauMin; t <= grid.tauMax; t += grid.step) {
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
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) void main();
