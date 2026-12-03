import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const config = readFileSync(path.join(root, 'apps/desktop/electron-builder.yml'), 'utf8');
const script = readFileSync(path.join(root, 'scripts/package-win-installer.ps1'), 'utf8');
const unpackedPackager = readFileSync(path.join(root, 'scripts/package-win.ps1'), 'utf8');

describe('per-user Windows installer configuration', () => {
  it('adds the x64 NSIS target and maps Windows tools and benchmark resources', () => {
    expect(config).toMatch(
      /win:\r?\n\x20{2}icon: assets\/icons\/icon\.ico\r?\n\x20{2}target:\r?\n\x20{4}- target: dir\r?\n\x20{6}arch: x64\r?\n\x20{4}- target: nsis\r?\n\x20{6}arch: x64\r?\n\x20{2}extraResources:\r?\n\x20{4}- from: build\/win-stage\/bin\r?\n\x20{6}to: bin/,
    );
    expect(config).toMatch(/from: build\/win-stage\/benchmark\r?\n\x20{6}to: benchmark/);
  });

  it('leaves Mac packaging on its existing resource path and target', () => {
    expect(config).toMatch(
      /mac:[\s\S]*?extraResources:\r?\n\x20{4}- from: build\/mac-stage\/bin\r?\n\x20{6}to: bin[\s\S]*?target:\r?\n\x20{4}- target: dir\r?\n\x20{6}arch: arm64/,
    );
  });

  it('generates the synthetic clip for Slice 3 and verifies it in the unpacked app', () => {
    expect(config).toMatch(/from: build\/win-stage\/benchmark\r?\n\x20{6}to: benchmark/);
    expect(unpackedPackager).toContain("if ($Slice -eq '3')");
    expect(unpackedPackager).toContain('scripts\\stage-benchmark-clip.ps1');
    expect(unpackedPackager).toContain('resources\\benchmark');
    expect(unpackedPackager).toContain("@('clip.wav', 'SOURCE.txt')");
  });

  it('forces a per-user one-click install and preserves user data on uninstall', () => {
    expect(config).toMatch(
      /nsis:\r?\n\x20{2}oneClick: true\r?\n\x20{2}perMachine: false\r?\n\x20{2}allowElevation: false\r?\n\x20{2}deleteAppDataOnUninstall: false\r?\n\x20{2}createStartMenuShortcut: true\r?\n\x20{2}createDesktopShortcut: false\r?\n\x20{2}runAfterFinish: false/,
    );
  });

  it('verifies the seven-tool input before packaging and never launches the installer', () => {
    expect(script).toContain('verify-win-package.mjs');
    expect(script).toContain('--slice 3');
    expect(script).toContain('resources\\benchmark');
    expect(script).toContain('Rebuild it with scripts\\package-win.ps1 -Slice 3.');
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
