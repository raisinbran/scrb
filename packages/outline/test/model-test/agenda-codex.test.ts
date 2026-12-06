import { afterAll, describe, expect, it } from 'vitest';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  childEnv,
  codexArgs,
  codexBackend,
  parseUsage,
  verifyChatGptAuth,
} from '../../eval/model-test/agenda-codex.js';

describe('agenda-codex adapter arguments', () => {
  it('builds a sandboxed, ephemeral, stdin-prompt command in a given directory', () => {
    const a = codexArgs('gpt-x', 'low', '/tmp/empty', '/tmp/last');
    expect(a).toContain('--ephemeral');
    expect(a.join(' ')).toContain('-s read-only');
    expect(a.join(' ')).toContain('-C /tmp/empty');
    expect(a).toContain('web_search="disabled"');
    expect(a.at(-1)).toBe('-');
    expect(a).not.toContain('--dangerously-bypass-approvals-and-sandbox');
  });

  it('allows High only on the one named model and refuses odd names', () => {
    expect(() => codexArgs('gpt-x', 'high', '/t', '/l')).toThrow('E_EFFORT_CAPPED');
    expect(() => codexArgs('gpt-6.2-sol', 'high', '/t', '/l')).toThrow('E_EFFORT_CAPPED');
    expect(() => codexArgs('gpt-6-luna', 'high', '/t', '/l')).not.toThrow();
    expect(() => codexArgs('gpt-x', 'extreme' as never, '/t', '/l')).toThrow('E_EFFORT_CAPPED');
    expect(() => codexArgs('x; rm', 'low', '/t', '/l')).toThrow('E_MODEL_NAME');
  });

  it('sums usage over turn.completed events and ignores other lines', () => {
    const jsonl = [
      '{"type":"thread.started"}',
      'not json',
      '{"type":"turn.completed","usage":{"input_tokens":100,"cached_input_tokens":40,"output_tokens":7}}',
      '{"type":"turn.completed","usage":{"input_tokens":5,"output_tokens":1}}',
    ].join('\n');
    expect(parseUsage(jsonl)).toEqual({ input: 105, cached: 40, output: 8 });
  });

  it('removes API-key variables from the child environment', () => {
    process.env.OPENAI_API_KEY = 'x';
    process.env.CODEX_API_KEY = 'y';
    const env = childEnv();
    expect(env.OPENAI_API_KEY).toBeUndefined();
    expect(env.CODEX_API_KEY).toBeUndefined();
    delete process.env.OPENAI_API_KEY;
    delete process.env.CODEX_API_KEY;
  });
});

// A fake `codex`, run through node so it works on every platform. FAKE_MODE picks the behaviour.
const base = mkdtempSync(join(tmpdir(), 'fake-codex-'));
const script = join(base, 'fake.cjs');
const argsLog = join(base, 'args.log');
writeFileSync(
  script,
  `
const fs = require('fs');
const a = process.argv.slice(2);
const mode = process.env.FAKE_MODE || 'ok';
if (a[0] === 'login') {
  // the real CLI writes its status to stderr
  console.error(mode === 'apikey' ? 'Logged in using an API key' : mode === 'signedout' ? 'Not logged in' : 'Logged in using ChatGPT');
  process.exit(mode === 'signedout' ? 1 : 0);
}
fs.appendFileSync(${JSON.stringify(argsLog)}, a.join(' ') + '\\n');
let input = '';
process.stdin.on('data', (d) => (input += d));
process.stdin.on('end', () => {
  if (mode === 'exit1') process.exit(1);
  if (mode === 'sleep') return setTimeout(() => {}, 60000);
  if (mode === 'big') { process.stdout.write('x'.repeat(5000)); return setTimeout(() => {}, 60000); }
  const last = a[a.indexOf('-o') + 1];
  fs.writeFileSync(last, JSON.stringify({ claims: [], echoed: input.length > 0 }));
  console.log(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 2 } }));
});
`,
);
afterAll(() => {
  delete process.env.FAKE_MODE;
});

const fake = (tmpRoot: string, extra: object = {}) => ({
  bin: process.execPath,
  binArgs: [script],
  tmpRoot,
  ...extra,
});
const req = { system: 's', user: 'u' };

describe('agenda-codex execution boundary (fake executable)', () => {
  it('runs in a scratch folder inside the temp root and removes it, returning the reply and usage', async () => {
    process.env.FAKE_MODE = 'ok';
    const root = mkdtempSync(join(tmpdir(), 'codex-root-'));
    const b = codexBackend('gpt-x', 'low', fake(root));
    const out = await b.complete(req);
    expect(JSON.parse(out)).toMatchObject({ echoed: true });
    expect(b.usage).toEqual({ input: 10, cached: 0, output: 2 });
    expect(readdirSync(root)).toEqual([]);
    const logged = readFileSync(argsLog, 'utf8');
    expect(logged).toContain('--ephemeral');
    expect(logged).toContain('-s read-only');
  });

  it('refuses a non-ChatGPT sign-in before any prompt is sent', async () => {
    const root = mkdtempSync(join(tmpdir(), 'codex-root-'));
    for (const mode of ['apikey', 'signedout']) {
      process.env.FAKE_MODE = mode;
      await expect(verifyChatGptAuth(fake(root))).rejects.toThrow('E_AUTH_MODE');
      const b = codexBackend('gpt-x', 'low', fake(root));
      await expect(b.complete(req)).rejects.toThrow('E_AUTH_MODE');
      expect(readdirSync(root)).toEqual([]);
    }
  });

  it('reports spawn failure, non-zero exit, timeout and oversized output with fixed codes and cleans up', async () => {
    const root = mkdtempSync(join(tmpdir(), 'codex-root-'));
    process.env.FAKE_MODE = 'ok';
    await expect(
      verifyChatGptAuth({ bin: join(base, 'missing-binary'), tmpRoot: root }),
    ).rejects.toThrow('E_CODEX_SPAWN');
    process.env.FAKE_MODE = 'exit1';
    await expect(codexBackend('gpt-x', 'low', fake(root)).complete(req)).rejects.toThrow(
      'E_CODEX_EXIT',
    );
    process.env.FAKE_MODE = 'sleep';
    await expect(
      codexBackend('gpt-x', 'low', fake(root, { timeoutMs: 400 })).complete(req),
    ).rejects.toThrow('E_CODEX_TIMEOUT');
    process.env.FAKE_MODE = 'big';
    await expect(
      codexBackend('gpt-x', 'low', fake(root, { maxOutBytes: 1000 })).complete(req),
    ).rejects.toThrow('E_CODEX_OUTPUT');
    expect(readdirSync(root)).toEqual([]);
  });
});
