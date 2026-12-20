import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scriptPath = path.join(root, 'scripts/build-win-installer.ps1');
const script = readFileSync(scriptPath, 'utf8');
const code = script
  .split('\n')
  .filter((line) => !line.trimStart().startsWith('#'))
  .join('\n');

describe('one-command Windows installer build', () => {
  it('builds only from a clean main fast-forwarded to origin/main', () => {
    expect(script).toContain("if ($branch -ne 'main')");
    expect(script).toContain('status --porcelain --untracked-files=all');
    expect(script).not.toMatch(/--untracked-files=no/);
    expect(script).toContain('merge --ff-only origin/main');
    expect(script).toContain('if ($commit -ne $remote)');
  });

  it('checks the .nvmrc Node version and stops before building on -CheckOnly', () => {
    expect(script).toContain("Join-Path $repo '.nvmrc'");
    expect(script).toContain('if ($nodeVersion -ne $wantNode)');
    const check = script.indexOf('if ($CheckOnly)');
    expect(check).toBeGreaterThan(script.indexOf('status --porcelain'));
    expect(check).toBeLessThan(script.indexOf('fetch origin main'));
  });

  it('runs the documented Slice 4 steps in order with both native helpers', () => {
    const steps = [
      'native\\windows-capture\\build.cmd',
      'native\\apm-filter\\build.cmd',
      'scripts\\stage-win-tools.mjs',
      'scripts\\package-win.ps1',
      'scripts\\package-win-installer.ps1',
      'scripts\\win-installer-candidate-manifest.mjs',
    ];
    const at = steps.map((step) => script.indexOf(step));
    expect(at.every((index) => index > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(script).toContain("'--capture-bin'");
    expect(script).toContain("'--apm-filter-bin'");
    expect(script).not.toContain('--hosted-source-evidence');
    expect(script).toMatch(/package-win-installer\.ps1'\) -Slice 4 -StagingDirectory \$stage/);
    expect(script).toMatch(/win-installer-candidate-manifest\.mjs'\) verify/);
  });

  it('never installs, launches or uploads the build', () => {
    expect(code).not.toMatch(/Start-Process|Invoke-Item|upload|gh release|--publish always/i);
    expect(code).not.toMatch(/& \$installer|& "\$installer"/);
  });

  it('copies the installer outside the repo, rechecks each copy and removes only its own output', () => {
    expect(script).toContain("Join-Path $env:USERPROFILE 'Scribe installers'");
    expect(script).toContain('if ((Get-Sha $copy) -ne (Get-Sha $file))');
    const removals = script.match(/Remove-Item[^\r\n]*/g) ?? [];
    expect(removals).toEqual([
      'Remove-Item -LiteralPath $stage -Recurse -Force',
      'Remove-Item -LiteralPath $built[0].FullName -Recurse -Force',
    ]);
    expect(script.lastIndexOf('Remove-Item')).toBeGreaterThan(script.indexOf('build-record.json'));
  });

  it.runIf(process.platform === 'win32')(
    'writes a settings template and stops when the settings file is missing',
    () => {
      const dir = mkdtempSync(path.join(os.tmpdir(), 'scrb-build-win-'));
      const tools = path.join(dir, 'tools.json');
      try {
        const run = spawnSync(
          'powershell.exe',
          [
            '-NoProfile',
            '-ExecutionPolicy',
            'Bypass',
            '-File',
            scriptPath,
            '-ToolsFile',
            tools,
            '-CheckOnly',
          ],
          { encoding: 'utf8' },
        );
        expect(run.status, run.stderr).toBe(1);
        expect(run.stdout).toContain('Fill in each empty path');
        expect(existsSync(tools)).toBe(true);
        const template = JSON.parse(readFileSync(tools, 'utf8').replace(/^\uFEFF/, ''));
        for (const key of [
          'whisperBin',
          'whisperSource',
          'sherpaBin',
          'sherpaLib',
          'sherpaArchive',
          'ffmpegBin',
          'nodeDir',
          'pythonDir',
        ]) {
          expect(template[key]).toBe('');
          expect(template.help[key]).toBeTruthy();
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});
