import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadAmiAgenda } from './agenda-ami.js';
import { runWhole } from './agenda-whole.js';
import { assertOutsideGit, safeWriteFile } from './agenda-twopass.js';
import type { Backend } from './backend.js';

/**
 * Dev-only route through a local, already signed-in Codex CLI (`codex exec`). Public AMI meetings only.
 * The prompt goes on stdin; Codex runs in an EMPTY temp directory, read-only sandbox, ephemeral session,
 * no user config or rules, web search off. Nothing is logged except counts: errors carry fixed codes,
 * never output text. Effort is capped at medium by code (High only on the one model the owner named) so a typo cannot burn the allowance.
 * The auth mode is verified with `codex login status` before every prompt: only a ChatGPT sign-in is accepted, the status
 * text is pinned from the first check and a different text before a later prompt or after a run discards the reply, and API-key
 * variables are removed from the child environment. This checks mode and status text only; it does not identify the account or
 * workspace. Native Codex can use available credits automatically, and no supported check of that exists yet, so live runs are
 * refused (E_NO_CHARGE_UNVERIFIED) until a route-specific no-charge verifier is supplied; tests inject a fake. Read-only sandboxing and an empty working directory limit side effects but
 * are NOT tool isolation; keep this adapter on public AMI text only until tool and connector isolation is verified.
 *
 *   npx tsx eval/model-test/agenda-codex.ts --ami <dir> --ami-ids ES2006a,ES2002a --out <file outside git> \
 *     --model <name> --effort low [--prompt v2] [--codex <path to codex>]
 */

export const EFFORTS = ['low', 'medium', 'high'] as const;
export type Effort = (typeof EFFORTS)[number];

/** Owner exception (2026-12-06): High is allowed on this one model only; every other model stays at medium or below. */
const HIGH_ALLOWED = /^gpt-6-luna$/;

export interface CodexUsage {
  input: number;
  cached: number;
  output: number;
}

export function codexArgs(model: string, effort: Effort, cwd: string, lastFile: string): string[] {
  if (!(EFFORTS as readonly string[]).includes(effort)) throw new Error('E_EFFORT_CAPPED');
  if (effort === 'high' && !HIGH_ALLOWED.test(model)) throw new Error('E_EFFORT_CAPPED');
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

export interface CodexOpts {
  bin?: string;
  /** Arguments placed before the Codex arguments (tests run a script through node). */
  binArgs?: string[];
  timeoutMs?: number;
  /** Parent folder for the per-call scratch folders. Default: the OS temporary directory. */
  tmpRoot?: string;
  /** Captured stdout limit in bytes. */
  maxOutBytes?: number;
  /** Limit for the reply file, checked before it is read. Default 1 MiB. */
  maxReplyBytes?: number;
  /**
   * Route-specific no-charge check, run before every prompt. It must resolve only when a supported restriction or
   * a verified no-charge account state applies to native Codex (including workspace billing) and reject otherwise.
   * An operator attestation about the partner-app credit setting is not such a check, because native Codex can use
   * available credits automatically. No verifier exists yet, so live runs are refused (fail closed); tests inject a fake.
   */
  verifyNoCharge?: () => Promise<void>;
}

/** Environment for the child: never pass an API key, so an API-key route cannot be used silently. */
export function childEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(OPENAI|CODEX)_API_KEY$/i.test(k)) delete env[k];
  return env;
}

/**
 * End a child and its descendants (process group on POSIX, taskkill /T on Windows). A descendant that deliberately
 * leaves the group (setsid) is not covered; the adapter is for supervised public-data runs, not unattended use.
 */
function killTree(p: ReturnType<typeof spawn>): void {
  if (p.pid === undefined) return;
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
    } else {
      process.kill(-p.pid, 'SIGKILL');
    }
  } catch {
    p.kill('SIGKILL');
  }
}

/** Run a process to completion with a timeout and a stdout cap; always waits for it to exit. */
function run(
  bin: string,
  args: string[],
  input: string,
  timeoutMs: number,
  maxOutBytes: number,
  captureStderr = false,
  cwd?: string,
): Promise<{ out: string; code: number | null; failed?: 'E_CODEX_TIMEOUT' | 'E_CODEX_OUTPUT' }> {
  return new Promise((resolve, reject) => {
    let p: ReturnType<typeof spawn>;
    try {
      p = spawn(bin, args, {
        stdio: ['pipe', 'pipe', captureStderr ? 'pipe' : 'ignore'],
        env: childEnv(),
        // The real working directory is the scratch folder, not only a CLI argument.
        ...(cwd ? { cwd } : {}),
        // Own process group on POSIX, so the whole tree can be ended; Windows uses taskkill /T.
        detached: process.platform !== 'win32',
      });
    } catch {
      reject(new Error('E_CODEX_SPAWN'));
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let failed: 'E_CODEX_TIMEOUT' | 'E_CODEX_OUTPUT' | undefined;
    const timer = setTimeout(() => {
      failed = 'E_CODEX_TIMEOUT';
      killTree(p);
    }, timeoutMs);
    const collect = (d: Buffer): void => {
      size += d.length;
      if (size > maxOutBytes) {
        failed = 'E_CODEX_OUTPUT';
        killTree(p);
        return;
      }
      chunks.push(d);
    };
    p.stdout!.on('data', collect);
    // `codex login status` reports on stderr, so the account check reads both streams.
    if (captureStderr) p.stderr!.on('data', collect);
    p.stdin!.on('error', () => {
      /* the child may exit before reading; the exit code decides */
    });
    p.on('error', () => {
      clearTimeout(timer);
      reject(new Error('E_CODEX_SPAWN'));
    });
    // Resolve only after the process has exited, so nothing writes after the caller cleans up.
    p.on('close', (code) => {
      clearTimeout(timer);
      resolve({ out: Buffer.concat(chunks).toString('utf8'), code, ...(failed ? { failed } : {}) });
    });
    p.stdin!.end(input);
  });
}

/**
 * Auth-mode check before any prompt is sent: `codex login status` must report a ChatGPT sign-in, so an API-key
 * route is refused. This checks the mode and the exact status text only. It does not identify the account or
 * workspace, so two different ChatGPT accounts whose status text is identical both pass; stable identity binding
 * belongs to the private-data service gate. Returns the normalized status text so callers can pin it.
 */
export async function verifyChatGptAuth(opts: CodexOpts = {}): Promise<string> {
  const r = await run(
    opts.bin ?? 'codex',
    [...(opts.binArgs ?? []), 'login', 'status'],
    '',
    30_000,
    64 * 1024,
    true,
    opts.tmpRoot ?? tmpdir(),
  );
  if (r.failed || r.code !== 0 || !/logged in using chatgpt/i.test(r.out) || /api key/i.test(r.out))
    throw new Error('E_AUTH_MODE');
  return r.out.trim().replace(/\s+/g, ' ');
}

export function codexBackend(
  model: string,
  effort: Effort,
  opts: CodexOpts = {},
): Backend & { usage: CodexUsage } {
  const usage: CodexUsage = { input: 0, cached: 0, output: 0 };
  let pinned: string | undefined;
  return {
    id: `codex-${model}-${effort}`,
    usage,
    async complete(req) {
      codexArgs(model, effort, '/x', '/y'); // validate model and effort before touching anything
      if (!opts.verifyNoCharge) throw new Error('E_NO_CHARGE_UNVERIFIED');
      try {
        await opts.verifyNoCharge();
      } catch (e) {
        throw new Error('E_NO_CHARGE_UNVERIFIED', { cause: e });
      }
      // Verified immediately before every prompt (not cached); the status text is pinned and compared after the run.
      const seen = await verifyChatGptAuth(opts);
      pinned ??= seen;
      if (seen !== pinned) throw new Error('E_AUTH_CHANGED');
      // Scratch layout: root/work is the empty working directory, root/last.txt is the reply file.
      const root = mkdtempSync(join(opts.tmpRoot ?? tmpdir(), 'codex-'));
      const work = join(root, 'work');
      mkdirSync(work);
      const lastFile = join(root, 'last.txt');
      try {
        const args = [...(opts.binArgs ?? []), ...codexArgs(model, effort, work, lastFile)];
        const prompt = `${req.system}\n\nDo not run commands or read files. Reply with only the JSON object.\n\n${req.user}`;
        const r = await run(
          opts.bin ?? 'codex',
          args,
          prompt,
          opts.timeoutMs ?? 600_000,
          opts.maxOutBytes ?? 16 * 1024 * 1024,
          false,
          work,
        );
        if (r.failed) throw new Error(r.failed);
        if (r.code !== 0) throw new Error('E_CODEX_EXIT');
        // The account must still be the verified one; otherwise the reply is discarded.
        if ((await verifyChatGptAuth(opts)) !== pinned) throw new Error('E_AUTH_CHANGED');
        const u = parseUsage(r.out);
        usage.input += u.input;
        usage.cached += u.cached;
        usage.output += u.output;
        if (statSync(lastFile).size > (opts.maxReplyBytes ?? 1024 * 1024))
          throw new Error('E_CODEX_OUTPUT');
        return readFileSync(lastFile, 'utf8');
      } catch (e) {
        throw new Error(
          e instanceof Error && /^E_[A-Z_]+$/.test(e.message) ? e.message : 'E_CODEX',
          { cause: e },
        );
      } finally {
        rmSync(root, { recursive: true, force: true });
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
  const variant = arg('prompt') === 'v2' ? 'v2' : 'v1';
  const bin = arg('codex');
  // No supported native-Codex no-charge verifier exists, so the command line always refuses before any transcript is sent.
  const noCharge = (): Promise<void> => Promise.reject(new Error('E_NO_CHARGE_UNVERIFIED'));
  const backend = codexBackend(model, effort, {
    ...(bin ? { bin } : {}),
    verifyNoCharge: noCharge,
  });
  await noCharge();
  await verifyChatGptAuth(bin ? { bin } : {});
  const files: unknown[] = [];
  const summary: object[] = [];
  for (const id of ids) {
    const m = loadAmiAgenda(dir, id);
    if (!m) throw new Error(`meeting ${id} not found`);
    const before = { ...backend.usage };
    const t = Date.now();
    const r = await runWhole(backend, m.lines, variant);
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
  safeWriteFile(out!, JSON.stringify(files));
  console.log(JSON.stringify({ extractor: backend.id, summary }, null, 2));
}

if (process.argv[1]?.endsWith('agenda-codex.ts')) await main();
