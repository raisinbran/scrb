import { loadAmiAgenda } from './agenda-ami.js';
import { assertOutsideGit, safeWriteFile } from './agenda-twopass.js';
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

export type PromptVariant = 'v1' | 'v2';

export function promptWhole(transcript: string, variant: PromptVariant = 'v1'): string {
  if (variant === 'v2') return promptWholeV2(transcript);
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

/**
 * Variant 2: asks for the outcome of each topic that was settled, with the range that spans the whole
 * discussion up to the point where the choice is stated, and keeps rejected options as their own decisions.
 */
function promptWholeV2(transcript: string): string {
  return [
    'Transcript. Every line is labelled L<number>, then the speaker.',
    transcript,
    '',
    'Go through the meeting and list every topic on which the group reached an outcome, plus actions and points left open.',
    'Rules:',
    '- decision: the group settled a choice, including choosing NOT to do something and ruling an option out. Write the OUTCOME ("The team chose X", "The team ruled out Y"), not the discussion. A proposal, opinion, brainstorm, description or recap of an earlier meeting is not a decision.',
    '- Give separate decisions for separate outcomes, even when they were made in one stretch of talk.',
    '- action: a task someone takes on; name who.',
    '- tentative: raised but explicitly left open.',
    '- "lines" must cover the discussion that led to the outcome and the lines where it was stated, like "L120-L151" (the whole stretch, not only the last sentence).',
    '- Each claim is one complete sentence of at most 40 words that names its subject, keeping numbers and names as said. Never copy a line label into the claim.',
    '- Do not list the same point twice.',
    'Reply as {"claims":[{"kind":"decision","lines":"L120-L151","claim":"..."}]}.',
  ].join('\n');
}

export interface WholeClaim {
  kind: 'decision' | 'action' | 'tentative';
  lines: string;
  claim: string;
}

const KINDS = new Set(['decision', 'action', 'tentative']);

/** Fixed error codes only: a reply that is not valid or has the wrong shape is never a silent empty result. */
export type WholeError = 'E_SHAPE' | 'E_PARSE' | 'E_BACKEND';

export interface WholeParsed {
  claims: WholeClaim[];
  /** Rows that were malformed or filtered (bad type, kind, range, too short, duplicate). */
  dropped: number;
  /** Set when the reply as a whole is unusable; claims is empty then. A valid empty list has no error. */
  error?: WholeError;
}

/** Parse the reply: validate row types without coercion, keep valid rows, count the rest. */
export function parseWhole(raw: unknown, total: number): WholeParsed {
  const list = (raw as { claims?: unknown } | null | undefined)?.claims;
  if (!Array.isArray(list)) return { claims: [], dropped: 0, error: 'E_SHAPE' };
  const claims: WholeClaim[] = [];
  let dropped = 0;
  const seen = new Set<string>();
  for (const r of list as unknown[]) {
    const row = r as Record<string, unknown> | null;
    if (
      row === null ||
      typeof row !== 'object' ||
      typeof row.kind !== 'string' ||
      typeof row.lines !== 'string' ||
      typeof row.claim !== 'string'
    ) {
      dropped += 1;
      continue;
    }
    const kind = row.kind.toLowerCase();
    const lines = row.lines.replace(/\s+/g, '');
    const m = /^L(\d+)(?:-L?(\d+))?$/.exec(lines);
    const from = m ? Number(m[1]) : 0;
    const to = m ? Number(m[2] ?? m[1]) : 0;
    const claim = cleanClaim(row.claim);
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
  variant: PromptVariant = 'v1',
): Promise<WholeParsed> {
  let out: string;
  try {
    out = await backend.complete({
      system: WHOLE_SYSTEM,
      user: promptWhole(transcriptOf(lines), variant),
    });
  } catch {
    return { claims: [], dropped: 0, error: 'E_BACKEND' };
  }
  let raw: unknown;
  try {
    raw = parseJson(out);
  } catch {
    return { claims: [], dropped: 0, error: 'E_PARSE' };
  }
  return parseWhole(raw, lines.length);
}

const transcriptOf = (lines: readonly { speaker: string; text: string }[]): string =>
  lines.map((l, i) => `L${i + 1} ${l.speaker}: ${l.text}`).join('\n');

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

/** Final result write: refuses live or dangling output links and replaces the file without following one. */
export function writeWholeResult(out: string, files: unknown[]): void {
  safeWriteFile(out, JSON.stringify(files));
}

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
  writeWholeResult(out!, files);
  console.log(JSON.stringify({ model: backend.id, summary }, null, 2));
}

if (process.argv[1]?.endsWith('agenda-whole.ts')) await main();
