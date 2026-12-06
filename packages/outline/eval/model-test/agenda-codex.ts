import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadAmiAgenda } from './agenda-ami.js';
import { runWhole } from './agenda-whole.js';
import { assertOutsideGit } from './agenda-twopass.js';
import type { Backend } from './backend.js';

/**
 * Dev-only route through a local, already signed-in Codex CLI (`codex exec`). Public AMI meetings only.
 * The prompt goes on stdin; Codex runs in an EMPTY temp directory, read-only sandbox, ephemeral session,
 * no user config or rules, web search off. Nothing is logged except counts: errors carry fixed codes,
 * never output text. Effort is capped at medium by code so a typo cannot burn the allowance.
 *
 *   npx tsx eval/model-test/agenda-codex.ts --ami <dir> --ami-ids ES2006a,ES2002a --out <file outside git> \
 *     --model <name> --effort low [--codex <path to codex>]
 */

export const EFFORTS = ['low', 'medium'] as const;
export type Effort = (typeof EFFORTS)[number];

export interface CodexUsage {
  input: number;
  cached: number;
  output: number;
}

export function codexArgs(model: string, effort: Effort, cwd: string, lastFile: string): string[] {
  if (!(EFFORTS as readonly string[]).includes(effort)) throw new Error('E_EFFORT_CAPPED');
  if (!/^[\w.-]+$/.test(model)) throw new Error('E_MODEL_NAME');
  return [
    'exec',
    '--json',
    '--ephemeral',
    '--skip-git-repo-check',
    '--ignore-user-config',
    '--ignore-rules',
    '-s',
    'read-only',
    '-C',
    cwd,
    '-m',
    model,
    '-c',
    `model_reasoning_effort="${effort}"`,
    '-c',
    'web_search="disabled"',
    '-o',
    lastFile,
    '-',
  ];
}

/** Sum token usage over JSONL events (turn.completed carries a usage object). Ignores unparseable lines. */
export function parseUsage(jsonl: string): CodexUsage {
  const u: CodexUsage = { input: 0, cached: 0, output: 0 };
  for (const line of jsonl.split('\n')) {
    try {
      const ev = JSON.parse(line) as { type?: string; usage?: Record<string, unknown> };
      if (ev.type !== 'turn.completed' || !ev.usage) continue;
      u.input += Number(ev.usage.input_tokens ?? 0);
      u.cached += Number(ev.usage.cached_input_tokens ?? 0);
      u.output += Number(ev.usage.output_tokens ?? 0);
    } catch {
      /* not an event line */
    }
  }
  return u;
}

export function codexBackend(
  model: string,
  effort: Effort,
  opts: { bin?: string; timeoutMs?: number } = {},
): Backend & { usage: CodexUsage } {
  const usage: CodexUsage = { input: 0, cached: 0, output: 0 };
  return {
    id: `codex-${model}-${effort}`,
    usage,
    async complete(req) {
      const dir = mkdtempSync(join(tmpdir(), 'codex-empty-'));
      const lastFile = join(dir, '..', `${dir.split('/').pop()}.last`);
      try {
        const args = codexArgs(model, effort, dir, lastFile);
        const prompt = `${req.system}\n\nDo not run commands or read files. Reply with only the JSON object.\n\n${req.user}`;
        const stdout = await new Promise<string>((resolve, reject) => {
          const p = spawn(opts.bin ?? 'codex', args, { stdio: ['pipe', 'pipe', 'ignore'] });
          let out = '';
          const timer = setTimeout(() => {
            p.kill('SIGKILL');
            reject(new Error('E_CODEX_TIMEOUT'));
          }, opts.timeoutMs ?? 600_000);
          p.stdout.on('data', (d: Buffer) => (out += d.toString()));
          p.on('error', () => reject(new Error('E_CODEX_SPAWN')));
          p.on('close', (code) => {
            clearTimeout(timer);
            if (code === 0) resolve(out);
            else reject(new Error('E_CODEX_EXIT'));
          });
          p.stdin.end(prompt);
        });
        const u = parseUsage(stdout);
        usage.input += u.input;
        usage.cached += u.cached;
        usage.output += u.output;
        return readFileSync(lastFile, 'utf8');
      } catch (e) {
        throw new Error(
          e instanceof Error && /^E_[A-Z_]+$/.test(e.message) ? e.message : 'E_CODEX',
          { cause: e },
        );
      } finally {
        rmSync(dir, { recursive: true, force: true });
        rmSync(join(dir, '..', `${dir.split('/').pop()}.last`), { force: true });
      }
    },
  };
}

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

async function main(): Promise<void> {
  const dir = arg('ami');
  const ids = (arg('ami-ids') ?? '').split(',').filter(Boolean);
  const out = arg('out');
  const model = arg('model');
  const effort = (arg('effort') ?? 'low') as Effort;
  if (!dir || ids.length === 0 || !model)
    throw new Error('--ami, --ami-ids and --model are required');
  assertOutsideGit(out);
  const bin = arg('codex');
  const backend = codexBackend(model, effort, bin ? { bin } : {});
  const files: unknown[] = [];
  const summary: object[] = [];
  for (const id of ids) {
    const m = loadAmiAgenda(dir, id);
    if (!m) throw new Error(`meeting ${id} not found`);
    const before = { ...backend.usage };
    const t = Date.now();
    const r = await runWhole(backend, m.lines);
    const chars = m.lines.reduce((n, l) => n + l.text.length + l.speaker.length + 8, 0);
    files.push({ meeting: id, extractor: backend.id, claims: r.claims });
    summary.push({
      meeting: id,
      lines: m.lines.length,
      approxPromptTokens: Math.round(chars / 4),
      claims: r.claims.length,
      decisions: r.claims.filter((c) => c.kind === 'decision').length,
      dropped: r.dropped,
      error: r.error ?? null,
      seconds: Math.round((Date.now() - t) / 1000),
      tokensIn: backend.usage.input - before.input,
      tokensCached: backend.usage.cached - before.cached,
      tokensOut: backend.usage.output - before.output,
    });
  }
  writeFileSync(out!, JSON.stringify(files));
  console.log(JSON.stringify({ extractor: backend.id, summary }, null, 2));
}

if (process.argv[1]?.endsWith('agenda-codex.ts')) await main();
