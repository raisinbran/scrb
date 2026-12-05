import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeFileSync } from 'node:fs';
import { httpBackend, type Backend } from './backend.js';
import { parseJson } from './run.js';
import { findCandidates, scoreRules } from './agenda-rules.js';
import { synthMeeting } from './agenda-synth.js';
import { LABELLED } from './agenda-verifier-set.js';

/**
 * Verifier pilot (dev-only, invented data only). A local model sees a candidate sentence with its label and
 * a little context and answers yes, no or uncertain. Only "yes" keeps a note, so anything else fails closed.
 *   npx tsx eval/model-test/agenda-verifier-pilot.ts --url http://127.0.0.1:8089 --model <id> --seeds "201,202" --out <file outside the repo>
 * Quote the seeds value in PowerShell, which otherwise splits it on commas.
 * Prints numbers only. With --out, the per-item verdicts (indices and verdicts, no text) go to that file.
 */

export const VERIFIER_SYSTEM =
  'You check whether one sentence from a meeting transcript really states what its label says. Reply with one JSON object only.';

export function promptVerify(label: string, before: readonly string[], text: string): string {
  const meaning =
    label === 'decision'
      ? 'a decision that has actually been made (not a suggestion, a question, a condition that is unmet, a doubt, or a postponement)'
      : 'a firm commitment by a named person or group to do something (not a possibility, a condition that is unmet, or a joke)';
  return [
    `Label: ${label}. This means ${meaning}.`,
    'Context lines, oldest first:',
    ...before.map((b) => `- ${b}`),
    `Sentence: ${text}`,
    'Does the sentence state what the label means? Reply as {"verdict":"yes"}, {"verdict":"no"} or {"verdict":"uncertain"}.',
  ].join('\n');
}

export type Verdict = 'yes' | 'no' | 'uncertain' | 'error';

export async function verify(
  backend: Backend,
  label: string,
  before: readonly string[],
  text: string,
): Promise<Verdict> {
  try {
    const raw = parseJson(
      await backend.complete({ system: VERIFIER_SYSTEM, user: promptVerify(label, before, text) }),
    ) as { verdict?: unknown };
    return raw.verdict === 'yes' || raw.verdict === 'no' || raw.verdict === 'uncertain'
      ? raw.verdict
      : 'error';
  } catch {
    return 'error';
  }
}

export interface PilotNumbers {
  labelled: {
    total: number;
    /** Real items kept (verdict yes). */
    trueKept: number;
    trueTotal: number;
    /** Not-real items wrongly kept. */
    falseKept: number;
    falseTotal: number;
    errors: number;
  };
  invented: {
    meetings: number;
    candidates: number;
    kept: number;
    /** Reference facts found by the rules finder, before and after the verifier. */
    foundBefore: number;
    foundAfter: number;
    referenceFacts: number;
    errors: number;
  };
  seconds: number;
  calls: number;
}

export async function runPilot(
  backend: Backend,
  seeds: number[],
  verdictsOut?: { labelled: Verdict[]; invented: Verdict[] },
): Promise<PilotNumbers> {
  const t0 = Date.now();
  let calls = 0;
  const n: PilotNumbers = {
    labelled: { total: 0, trueKept: 0, trueTotal: 0, falseKept: 0, falseTotal: 0, errors: 0 },
    invented: {
      meetings: seeds.length,
      candidates: 0,
      kept: 0,
      foundBefore: 0,
      foundAfter: 0,
      referenceFacts: 0,
      errors: 0,
    },
    seconds: 0,
    calls: 0,
  };
  for (const s of LABELLED) {
    const v = await verify(backend, s.label, s.before, s.text);
    calls += 1;
    verdictsOut?.labelled.push(v);
    n.labelled.total += 1;
    if (v === 'error') n.labelled.errors += 1;
    if (s.truth) {
      n.labelled.trueTotal += 1;
      if (v === 'yes') n.labelled.trueKept += 1;
    } else {
      n.labelled.falseTotal += 1;
      if (v === 'yes') n.labelled.falseKept += 1;
    }
  }
  for (const seed of seeds) {
    const m = synthMeeting(seed);
    const cands = findCandidates(m.lines, { agenda: m.agenda });
    const kept = [];
    for (const c of cands) {
      if (c.kind !== 'decision' && c.kind !== 'action') {
        kept.push(c);
        continue;
      }
      const i = c.cite!.from - 1;
      const before = m.lines.slice(Math.max(0, i - 2), i).map((l) => l.text);
      const v = await verify(backend, c.kind, before, c.text);
      calls += 1;
      verdictsOut?.invented.push(v);
      if (v === 'error') n.invented.errors += 1;
      if (v === 'yes') kept.push(c);
    }
    n.invented.candidates += cands.length;
    n.invented.kept += kept.length;
    const sum = (r: Record<string, number>): number => (r.decision ?? 0) + (r.action ?? 0);
    n.invented.foundBefore += sum(scoreRules(m, cands).found);
    n.invented.foundAfter += sum(scoreRules(m, kept).found);
    n.invented.referenceFacts += sum(scoreRules(m, cands).gold);
  }
  n.seconds = Math.round((Date.now() - t0) / 1000);
  n.calls = calls;
  return n;
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main(): Promise<void> {
  const url = arg('url') ?? 'http://127.0.0.1:8089';
  const model = arg('model') ?? 'local';
  const seeds = (arg('seeds') ?? '201,202').split(',').map(Number);
  const out = arg('out');
  const verdicts = { labelled: [] as Verdict[], invented: [] as Verdict[] };
  // A verdict is one short JSON object: cap the reply and turn off a thinking model's reasoning.
  const backend = httpBackend(url, model, {
    maxTokens: 48,
    extraBody: { chat_template_kwargs: { enable_thinking: false } },
  });
  const n = await runPilot(backend, seeds, verdicts);
  console.log(JSON.stringify(n, null, 2));
  if (out) writeFileSync(out, JSON.stringify(verdicts));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e: unknown) => {
    console.log('FAILED', e instanceof Error ? e.message : 'unknown');
    process.exitCode = 1;
  });
}
