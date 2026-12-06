import { writeFileSync } from 'node:fs';
import { loadAmiAgenda } from './agenda-ami.js';
import { assertOutsideGit } from './agenda-twopass.js';
import { cleanClaim, usableClaim } from './agenda-hygiene.js';
import { httpBackend, type Backend } from './backend.js';
import { parseJson } from './run.js';

/**
 * Whole-meeting single pass (dev-only). The entire transcript goes into one prompt and the model lists
 * decisions, actions and open points with line ranges. No windows, no candidate pass. Claims go only to
 * --out, which must be outside git; stdout carries counts. Score by meaning with an independent judge,
 * as for the strong-model upper bound (docs/research/agenda-notes-upper-bound-20261206.md).
 *
 *   npx tsx eval/model-test/agenda-whole.ts --ami <dir> --ami-ids ES2006a,ES2002a --out <file outside git> \
 *     --url http://127.0.0.1:8089 --no-think --max-tokens 3000
 * Serve the model with a context of at least 24576 (about 16k tokens for the longest of the four).
 */

export const WHOLE_SYSTEM =
  'You read one meeting transcript and list what the group decided. Use only what the transcript says. Never invent.';

export function promptWhole(transcript: string): string {
  return [
    'Transcript. Every line is labelled L<number>, then the speaker.',
    transcript,
    '',
    'List the decisions, action items and clearly open (tentative) points in this meeting.',
    'Rules:',
    '- decision: a choice the group settled, including a choice NOT to do something. A proposal, opinion, brainstorm, description or recap of an earlier meeting is not a decision.',
    '- action: a task someone takes on; name who.',
    '- tentative: raised but explicitly left open.',
    '- Write each claim as one complete sentence of at most 40 words that names its subject, keeping numbers and names as said. Never copy a line label into the claim.',
    '- "lines" is the range that shows it, like "L120-L131" (a single line like "L45" is fine).',
    '- Do not list the same point twice.',
    'Reply as {"claims":[{"kind":"decision","lines":"L120-L131","claim":"..."}]}.',
  ].join('\n');
}

export interface WholeClaim {
  kind: 'decision' | 'action' | 'tentative';
  lines: string;
  claim: string;
}

const KINDS = new Set(['decision', 'action', 'tentative']);

/** Parse the reply, keep valid kinds and ranges inside the meeting, clean and filter claims. */
export function parseWhole(raw: unknown, total: number): { claims: WholeClaim[]; dropped: number } {
  const list = (raw as { claims?: unknown })?.claims;
  const claims: WholeClaim[] = [];
  let dropped = 0;
  const seen = new Set<string>();
  for (const r of Array.isArray(list) ? (list as Record<string, unknown>[]) : []) {
    const kind = String(r.kind ?? '').toLowerCase();
    const lines = String(r.lines ?? '').replace(/\s+/g, '');
    const m = /^L(\d+)(?:-L?(\d+))?$/.exec(lines);
    const from = m ? Number(m[1]) : 0;
    const to = m ? Number(m[2] ?? m[1]) : 0;
    const claim = cleanClaim(String(r.claim ?? ''));
    const key = claim.toLowerCase();
    if (
      !KINDS.has(kind) ||
      !m ||
      from < 1 ||
      to < from ||
      to > total ||
      !usableClaim(claim).ok ||
      seen.has(key)
    ) {
      dropped += 1;
      continue;
    }
    seen.add(key);
    claims.push({ kind: kind as WholeClaim['kind'], lines, claim });
  }
  return { claims, dropped };
}

export async function runWhole(
  backend: Backend,
  lines: readonly { speaker: string; text: string }[],
): Promise<{ claims: WholeClaim[]; dropped: number; error?: string }> {
  const transcript = lines.map((l, i) => `L${i + 1} ${l.speaker}: ${l.text}`).join('\n');
  try {
    const out = await backend.complete({ system: WHOLE_SYSTEM, user: promptWhole(transcript) });
    return parseWhole(parseJson(out), lines.length);
  } catch (e) {
    return { claims: [], dropped: 0, error: e instanceof Error ? e.message : 'x' };
  }
}

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

async function main(): Promise<void> {
  const dir = arg('ami');
  const ids = (arg('ami-ids') ?? '').split(',').filter(Boolean);
  const out = arg('out');
  if (!dir || ids.length === 0) throw new Error('--ami <dir> and --ami-ids are required');
  assertOutsideGit(out);
  const backend = httpBackend(
    arg('url') ?? 'http://127.0.0.1:8089',
    arg('model-label') ?? 'local',
    {
      maxTokens: Number(arg('max-tokens') ?? 3000),
      ...(process.argv.includes('--no-think')
        ? { extraBody: { chat_template_kwargs: { enable_thinking: false } } }
        : {}),
    },
  );
  const files: unknown[] = [];
  const summary: object[] = [];
  for (const id of ids) {
    const m = loadAmiAgenda(dir, id);
    if (!m) throw new Error(`meeting ${id} not found`);
    const t = Date.now();
    const r = await runWhole(backend, m.lines);
    files.push({ meeting: id, extractor: backend.id, claims: r.claims });
    summary.push({
      meeting: id,
      lines: m.lines.length,
      claims: r.claims.length,
      decisions: r.claims.filter((c) => c.kind === 'decision').length,
      dropped: r.dropped,
      error: r.error ?? null,
      seconds: Math.round((Date.now() - t) / 1000),
    });
  }
  writeFileSync(out!, JSON.stringify(files));
  console.log(JSON.stringify({ model: backend.id, summary }, null, 2));
}

if (process.argv[1]?.endsWith('agenda-whole.ts')) await main();
