import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { statusMissing } from './check-gate-status.mjs';

describe('statusMissing', () => {
  it('flags gate files changed without STATUS.md', () => {
    expect(statusMissing(['docs/gates/gate-6.md', 'README.md'])).toEqual(['docs/gates/gate-6.md']);
  });
  it('accepts a gate change that also updates STATUS.md', () => {
    expect(statusMissing(['docs/gates/gate-6.md', 'docs/gates/STATUS.md'])).toEqual([]);
  });
  it('ignores STATUS.md alone and unrelated files', () => {
    expect(statusMissing(['docs/gates/STATUS.md'])).toEqual([]);
    expect(statusMissing(['docs/plans/x.md'])).toEqual([]);
  });
});

describe('check-gate-status CLI in a disposable repo', () => {
  const script = join(dirname(fileURLToPath(import.meta.url)), 'check-gate-status.mjs');
  const sh = (cwd, ...a) => execFileSync('git', a, { cwd, stdio: 'pipe' });
  const put = (cwd, f, t) => {
    mkdirSync(join(cwd, f, '..'), { recursive: true });
    writeFileSync(join(cwd, f), t);
  };
  const setup = () => {
    const d = mkdtempSync(join(tmpdir(), 'gate-status-'));
    sh(d, 'init', '-q', '-b', 'main');
    sh(d, 'config', 'user.email', 't@example.com');
    sh(d, 'config', 'user.name', 't');
    put(d, 'docs/gates/STATUS.md', 'v1');
    put(d, 'docs/gates/gate-1.md', 'a');
    sh(d, 'add', '-A');
    sh(d, 'commit', '-qm', 'base');
    sh(d, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    sh(d, 'checkout', '-qb', 'pr');
    return d;
  };
  const run = (d, ci) => {
    const env = { ...process.env };
    delete env.CI;
    if (ci) env.CI = 'true';
    return spawnSync('node', [script], { cwd: d, env, encoding: 'utf8' }).status;
  };
  const commit = (d) => {
    sh(d, 'add', '-A');
    sh(d, 'commit', '-qm', 'change');
  };

  it('fails a gate-only change and passes one that updates STATUS.md', () => {
    const d = setup();
    put(d, 'docs/gates/gate-1.md', 'b');
    commit(d);
    expect(run(d)).toBe(1);
    put(d, 'docs/gates/STATUS.md', 'v2');
    commit(d);
    expect(run(d)).toBe(0);
  });
  it('fails when STATUS.md is deleted', () => {
    const d = setup();
    rmSync(join(d, 'docs/gates/STATUS.md'));
    put(d, 'docs/gates/gate-1.md', 'b');
    commit(d);
    expect(run(d)).toBe(1);
  });
  it('fails when a gate file is moved out of docs/gates/', () => {
    const d = setup();
    sh(d, 'mv', 'docs/gates/gate-1.md', 'elsewhere.md');
    commit(d);
    expect(run(d)).toBe(1);
  });
  it('skips a missing origin/main locally but fails in CI', () => {
    const d = setup();
    sh(d, 'update-ref', '-d', 'refs/remotes/origin/main');
    expect(run(d)).toBe(0);
    expect(run(d, true)).toBe(1);
  });
  it('fails when the comparison itself errors', () => {
    const d = setup();
    sh(d, 'checkout', '-q', '--orphan', 'other');
    put(d, 'docs/gates/STATUS.md', 'x');
    sh(d, 'add', '-A');
    sh(d, 'commit', '-qm', 'unrelated');
    expect(run(d, true)).toBe(1);
  });
});
