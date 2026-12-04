import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = readFileSync(path.join(root, 'apps/desktop/electron-builder.yml'), 'utf8');
const script = readFileSync(path.join(root, 'scripts/package-win-installer.ps1'), 'utf8');

describe('per-user Windows installer configuration', () => {
  it('ships the benchmark clip and its credit under resources/benchmark on Mac and Windows', () => {
    expect(config).toMatch(
      /mac:[\s\S]*?from: assets\/benchmark\/clip\.wav\s+to: benchmark\/clip\.wav[\s\S]*?from: assets\/benchmark\/CREDITS\.md\s+to: benchmark\/CREDITS\.md[\s\S]*?win:[\s\S]*?from: assets\/benchmark\/clip\.wav\s+to: benchmark\/clip\.wav[\s\S]*?from: assets\/benchmark\/CREDITS\.md\s+to: benchmark\/CREDITS\.md/,
    );
  });

  it('pins the committed benchmark bytes and documents their licensed source', () => {
    const assets = path.join(root, 'apps/desktop/assets/benchmark');
    const clip = readFileSync(path.join(assets, 'clip.wav'));
    const credit = readFileSync(path.join(assets, 'CREDITS.md'), 'utf8');
    expect(clip.length).toBe(1_120_044);
    expect(createHash('sha256').update(clip).digest('hex')).toBe(
      'cf6685325bb800669ff1eec3003347ac948a88a4b377bc1fafe003bdbc4ad0f9',
    );
    expect(credit).toContain('cf6685325bb800669ff1eec3003347ac948a88a4b377bc1fafe003bdbc4ad0f9');
    expect(credit).toContain('ES2004a.Mix-Headset.wav');
    expect(credit).toContain('https://creativecommons.org/licenses/by/4.0/');
    expect(credit).toContain('resources/benchmark/CREDITS.md');
    expect(credit).toContain('Scribe.app/Contents/Resources/benchmark/CREDITS.md');
  });

  it('adds only the x64 NSIS target and keeps Windows resources mapped to resources/bin', () => {
    expect(config).toMatch(
      /win:\r?\n\x20{2}icon: assets\/icons\/icon\.ico\r?\n\x20{2}target:\r?\n\x20{4}- target: dir\r?\n\x20{6}arch: x64\r?\n\x20{4}- target: nsis\r?\n\x20{6}arch: x64\r?\n\x20{2}extraResources:\r?\n\x20{4}- from: build\/win-stage\/bin\r?\n\x20{6}to: bin/,
    );
  });

  it('leaves Mac packaging on its existing resource path and target', () => {
    expect(config).toMatch(
      /mac:[\s\S]*?extraResources:\r?\n\x20{4}- from: build\/mac-stage\/bin\r?\n\x20{6}to: bin[\s\S]*?target:\r?\n\x20{4}- target: dir\r?\n\x20{6}arch: arm64/,
    );
  });

  it('forces a per-user one-click install and preserves user data on uninstall', () => {
    expect(config).toMatch(
      /nsis:\r?\n\x20{2}oneClick: true\r?\n\x20{2}perMachine: false\r?\n\x20{2}allowElevation: false\r?\n\x20{2}deleteAppDataOnUninstall: false\r?\n\x20{2}createStartMenuShortcut: true\r?\n\x20{2}createDesktopShortcut: false\r?\n\x20{2}runAfterFinish: false/,
    );
  });

  it('verifies the selected slice before packaging and never launches the installer', () => {
    expect(script).toContain('verify-win-package.mjs');
    expect(script).toContain("[ValidateSet('3', '4')]");
    expect(script).toContain("[string]$Slice = '3'");
    expect(script).toContain('--slice $Slice');
    expect(script).toContain('--prepackaged $prepackaged');
    expect(script).toContain('--publish never');
    expect(script).toContain('Get-FileHash -LiteralPath $installer -Algorithm SHA256');
    expect(script).toContain('[IO.Path]::GetFullPath($BuilderCli)');
    expect(script).not.toMatch(/Start-Process|Invoke-Expression|Remove-Item/);
  });

  it('builds into a fresh per-run directory and refuses stale output', () => {
    expect(script).toContain("release-installer-build-$([guid]::NewGuid().ToString('N'))");
    expect(script).toContain('Refusing to reuse pre-existing installer output directory');
    expect(script).toContain('New-Item -ItemType Directory -Path $output');
    expect(script).toContain('"--config.directories.output=$outputFolder"');
  });
});
