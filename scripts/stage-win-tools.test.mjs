import { afterEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CAPTURE_TOOL,
  APM_FILTER_TOOL,
  GPU_TOOLS,
  VULKAN_BUILD_PINS,
  createApmFilterBuildManifest,
  createCaptureBuildManifest,
  parseDumpbinArchitecture,
  parseDumpbinDependencies,
  REQUIRED_TOOLS,
  stageWindowsTools,
  validateApmFilterBuildManifest,
  validateCaptureBuildManifest,
} from './stage-win-tools.mjs';

const temporary = [];
afterEach(() => {
  for (const directory of temporary.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'scrb-stage-win-tools-'));
  temporary.push(root);
  const whisper = path.join(root, 'whisper');
  const sherpa = path.join(root, 'sherpa');
  const ffmpeg = path.join(root, 'ffmpeg');
  const runtime = path.join(root, 'runtime');
  const system32 = path.join(root, 'system32');
  const licenses = path.join(root, 'licenses');
  for (const directory of [whisper, sherpa, ffmpeg, runtime, system32, licenses]) {
    mkdirSync(directory);
  }

  const toolSources = Object.fromEntries(
    REQUIRED_TOOLS.map((name) => {
      const directory = name.startsWith('whisper-')
        ? whisper
        : name === 'scrb-sherpa.exe'
          ? sherpa
          : ffmpeg;
      const source = path.join(directory, name);
      writeFileSync(source, `tool:${name}`);
      return [name, source];
    }),
  );
  writeFileSync(path.join(whisper, 'whisper.dll'), 'whisper runtime');
  writeFileSync(path.join(whisper, 'ggml.dll'), 'ggml runtime');
  writeFileSync(path.join(sherpa, 'sherpa-onnx-c-api.dll'), 'sherpa runtime');
  writeFileSync(path.join(sherpa, 'onnxruntime.dll'), 'onnx runtime');
  writeFileSync(path.join(runtime, 'msvcp140.dll'), 'msvc runtime');
  writeFileSync(path.join(system32, 'kernel32.dll'), 'windows api');
  writeFileSync(path.join(licenses, 'MIT.txt'), 'MIT license fixture');
  const notices = path.join(root, 'THIRD_PARTY_NOTICES.md');
  writeFileSync(notices, 'fixture notices');

  const dependencies = {
    'whisper-cli.exe': ['whisper.dll', 'MSVCP140.dll', 'kernel32.dll'],
    'whisper-server.exe': ['whisper.dll', 'MSVCP140.dll'],
    'whisper-vad-speech-segments.exe': ['whisper.dll'],
    'whisper.dll': ['ggml.dll'],
    'ggml.dll': ['kernel32.dll'],
    'scrb-sherpa.exe': ['sherpa-onnx-c-api.dll'],
    'sherpa-onnx-c-api.dll': ['onnxruntime.dll', 'MSVCP140.dll'],
  };
  const inspectDependencies = (file) => dependencies[path.basename(file)] ?? [];

  return {
    root,
    outputDir: path.join(root, 'stage', 'bin'),
    toolSources,
    sourceDirectories: [runtime, whisper, sherpa, ffmpeg],
    system32Path: system32,
    inspectDependencies,
    pinnedRuntimeHashes: {
      'msvcp140.dll': createHash('sha256').update('msvc runtime').digest('hex'),
    },
    noticesPath: notices,
    licensesDirectory: licenses,
    provenance: { fixture: true },
  };
}

function captureBuildFixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'scrb-capture-build-manifest-'));
  temporary.push(root);
  const captureSource = path.join(root, 'capture-src');
  const opusSource = path.join(root, 'opus-src');
  mkdirSync(captureSource);
  mkdirSync(opusSource);
  const captureBinary = path.join(root, CAPTURE_TOOL);
  const buildScript = path.join(root, 'build.cmd');
  const opusLibrary = path.join(root, 'opus.lib');
  writeFileSync(path.join(captureSource, 'main.cpp'), 'capture source v1');
  writeFileSync(captureBinary, 'capture binary v1');
  writeFileSync(buildScript, 'cl /O2 /MD /std:c++17');
  writeFileSync(opusLibrary, 'opus library v1');
  const commits = { repositoryHead: 'a'.repeat(40), sourceFileCommit: 'b'.repeat(40) };
  const opusSourceCommit = 'c'.repeat(40);
  const manifest = createCaptureBuildManifest({
    ...commits,
    captureBinary,
    captureSource,
    buildScript,
    opusSourceCommit,
    opusLibrary,
  });
  return { captureBinary, captureSource, buildScript, opusSourceCommit, opusLibrary, manifest };
}

function apmFilterBuildFixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'scrb-apm-build-'));
  temporary.push(root);
  const files = {
    helperBinary: path.join(root, APM_FILTER_TOOL),
    helperSource: path.join(root, 'apm_filter.cpp'),
    mesonBuild: path.join(root, 'meson.build'),
    buildScript: path.join(root, 'build.cmd'),
  };
  writeFileSync(files.helperBinary, 'echo binary v1');
  writeFileSync(files.helperSource, 'echo source v1');
  writeFileSync(files.mesonBuild, 'meson v1');
  writeFileSync(files.buildScript, 'build v1');
  const identity = { sourceFileCommit: 'b'.repeat(40), webrtcSourceCommit: 'c'.repeat(40) };
  const manifest = createApmFilterBuildManifest({
    repositoryHead: 'a'.repeat(40),
    ...identity,
    ...files,
  });
  return { files, identity, manifest };
}

describe('stage-win-tools', () => {
  it('accepts an echo helper only when binary and sources match the build-time manifest', () => {
    const { files, identity, manifest } = apmFilterBuildFixture();
    expect(validateApmFilterBuildManifest(manifest, { ...files, ...identity })).toEqual(manifest);
  });

  it.each([
    ['helperBinary', 'binarySha256'],
    ['helperSource', 'sourceSha256'],
    ['mesonBuild', 'mesonBuildSha256'],
    ['buildScript', 'buildScriptSha256'],
  ])('rejects a stale echo helper when %s changed after the build', (input, field) => {
    const { files, identity, manifest } = apmFilterBuildFixture();
    writeFileSync(files[input], 'changed after build');
    expect(() => validateApmFilterBuildManifest(manifest, { ...files, ...identity })).toThrow(
      new RegExp(`${field} does not match`),
    );
  });

  it('rejects an echo helper with a missing or foreign build manifest', () => {
    const { files, identity, manifest } = apmFilterBuildFixture();
    expect(() => validateApmFilterBuildManifest(undefined, { ...files, ...identity })).toThrow(
      /missing or has an unsupported schema/,
    );
    expect(() =>
      validateApmFilterBuildManifest(manifest, {
        ...files,
        ...identity,
        webrtcSourceCommit: 'd'.repeat(40),
      }),
    ).toThrow(/webrtcSourceCommit does not match/);
  });

  it('parses DLL imports from dumpbin output', () => {
    expect(
      parseDumpbinDependencies(
        'Image has the following dependencies:\r\n  KERNEL32.dll\r\n  whisper.dll\r\n  \r\n',
      ),
    ).toEqual(['KERNEL32.dll', 'whisper.dll']);
  });

  it('identifies the capture helper architecture from dumpbin headers', () => {
    expect(parseDumpbinArchitecture('FILE HEADER VALUES\r\n  8664 machine (x64)\r\n')).toBe('x64');
    expect(parseDumpbinArchitecture('FILE HEADER VALUES\r\n  14c machine (x86)\r\n')).toBe('x86');
    expect(parseDumpbinArchitecture('no machine header')).toBeUndefined();
  });

  it('accepts a capture helper only when the binary and current build inputs match its manifest', () => {
    const config = captureBuildFixture();
    expect(
      validateCaptureBuildManifest(config.manifest, {
        captureBinary: config.captureBinary,
        captureSource: config.captureSource,
        buildScript: config.buildScript,
        sourceFileCommit: 'b'.repeat(40),
        opusSourceCommit: config.opusSourceCommit,
        opusLibrary: config.opusLibrary,
      }),
    ).toEqual(config.manifest);

    writeFileSync(path.join(config.captureSource, 'main.cpp'), 'capture source v2');
    expect(() =>
      validateCaptureBuildManifest(config.manifest, {
        captureBinary: config.captureBinary,
        captureSource: config.captureSource,
        buildScript: config.buildScript,
        sourceFileCommit: 'b'.repeat(40),
        opusSourceCommit: config.opusSourceCommit,
        opusLibrary: config.opusLibrary,
      }),
    ).toThrow(/sourceTreeSha256 does not match/);
  });

  it('rejects a capture binary or libopus input changed after the attested build', () => {
    const config = captureBuildFixture();
    writeFileSync(config.captureBinary, 'stale or replaced capture binary');
    expect(() =>
      validateCaptureBuildManifest(config.manifest, {
        captureBinary: config.captureBinary,
        captureSource: config.captureSource,
        buildScript: config.buildScript,
        sourceFileCommit: 'b'.repeat(40),
        opusSourceCommit: config.opusSourceCommit,
        opusLibrary: config.opusLibrary,
      }),
    ).toThrow(/captureBinarySha256 does not match/);

    writeFileSync(config.captureBinary, 'capture binary v1');
    writeFileSync(config.opusLibrary, 'different opus library');
    expect(() =>
      validateCaptureBuildManifest(config.manifest, {
        captureBinary: config.captureBinary,
        captureSource: config.captureSource,
        buildScript: config.buildScript,
        sourceFileCommit: 'b'.repeat(40),
        opusSourceCommit: config.opusSourceCommit,
        opusLibrary: config.opusLibrary,
      }),
    ).toThrow(/opusLibrarySha256 does not match/);
  });

  it('stages the Vulkan builds without the loader, which only they may leave out', () => {
    const config = fixture();
    const gpu = path.join(config.root, 'whisper-gpu');
    mkdirSync(gpu);
    for (const name of GPU_TOOLS) {
      config.toolSources[name] = path.join(gpu, name.replace('-gpu', ''));
      writeFileSync(config.toolSources[name], `gpu:${name}`);
    }
    const plain = config.inspectDependencies;
    config.inspectDependencies = (file) =>
      file.startsWith(gpu) ? ['vulkan-1.dll', 'MSVCP140.dll'] : plain(file);
    const audit = stageWindowsTools({ ...config, includeGpu: true, verifyTools: () => undefined });
    expect(audit.files.map((entry) => entry.name)).toEqual(expect.arrayContaining(GPU_TOOLS));
    expect(audit.systemDependencies).toContain('vulkan-1.dll');
    expect(existsSync(path.join(config.outputDir, 'vulkan-1.dll'))).toBe(false);

    const other = fixture();
    other.inspectDependencies = () => ['vulkan-1.dll'];
    expect(() => stageWindowsTools({ ...other, verifyTools: () => undefined })).toThrow(
      /vulkan-1\.dll/,
    );
  });

  it('records the same source commits that the Vulkan build script checks out', () => {
    const script = readFileSync('scripts/build-win-vulkan-whisper.ps1', 'utf8');
    for (const commit of Object.values(VULKAN_BUILD_PINS)) expect(script).toContain(commit);
  });

  it('copies six tools and recursively stages their non-system DLLs and notices', () => {
    const config = fixture();
    let verified = false;
    const audit = stageWindowsTools({
      ...config,
      verifyTools: (directory, system32) => {
        expect(directory).toBe(path.resolve(config.outputDir));
        expect(system32).toBe(config.system32Path);
        for (const name of REQUIRED_TOOLS)
          expect(existsSync(path.join(directory, name))).toBe(true);
        verified = true;
      },
    });

    expect(verified).toBe(true);
    expect(audit.files.filter((file) => file.name.endsWith('.exe'))).toHaveLength(6);
    const stagedNames = audit.files.map((file) => file.name.toLowerCase());
    expect(stagedNames).toContain('ggml.dll');
    expect(stagedNames).toContain('msvcp140.dll');
    expect(stagedNames).toContain('onnxruntime.dll');
    expect(audit.systemDependencies).toContain('kernel32.dll');
    expect(
      audit.dependencyEdges.some(
        (edge) => edge.from === 'ggml.dll' && edge.resolution === 'System32',
      ),
    ).toBe(true);
  });

  it('stages the source-identified capture helper and audits its runtime closure', () => {
    const config = fixture();
    const captureDirectory = path.join(config.root, 'capture');
    mkdirSync(captureDirectory);
    const capturePath = path.join(captureDirectory, CAPTURE_TOOL);
    writeFileSync(capturePath, 'capture helper fixture');
    config.toolSources[CAPTURE_TOOL] = capturePath;
    config.sourceDirectories.push(captureDirectory);
    const inspectBase = config.inspectDependencies;
    config.inspectDependencies = (file) =>
      path.basename(file) === CAPTURE_TOOL ? ['MSVCP140.dll', 'kernel32.dll'] : inspectBase(file);
    let verified = false;

    const audit = stageWindowsTools({
      ...config,
      includeCapture: true,
      captureProvenance: {
        sourceCommit: 'a'.repeat(40),
        sourceTreeSha256: 'b'.repeat(64),
        opusSourceCommit: 'c'.repeat(40),
        opusLibrarySha256: 'd'.repeat(64),
      },
      verifyTools: (directory) => {
        expect(existsSync(path.join(directory, CAPTURE_TOOL))).toBe(true);
        verified = true;
      },
    });

    expect(verified).toBe(true);
    expect(audit.files.filter((file) => file.name.endsWith('.exe'))).toHaveLength(7);
    expect(
      audit.dependencyEdges.some(
        (edge) => edge.from === CAPTURE_TOOL && edge.dependency === 'MSVCP140.dll',
      ),
    ).toBe(true);
  });

  it('requires source provenance when staging the capture helper', () => {
    const config = fixture();
    const capturePath = path.join(config.root, CAPTURE_TOOL);
    writeFileSync(capturePath, 'capture helper fixture');
    config.toolSources[CAPTURE_TOOL] = capturePath;
    expect(() => stageWindowsTools({ ...config, includeCapture: true })).toThrow(
      /capture source provenance is required/,
    );
  });

  it('stages the echo helper only with its attested slice-3 tools and audits its runtime closure', () => {
    const config = fixture();
    const capturePath = path.join(config.root, CAPTURE_TOOL);
    const apmFilterPath = path.join(config.root, APM_FILTER_TOOL);
    writeFileSync(capturePath, 'capture helper fixture');
    writeFileSync(apmFilterPath, 'echo helper fixture');
    config.toolSources[CAPTURE_TOOL] = capturePath;
    config.toolSources[APM_FILTER_TOOL] = apmFilterPath;
    config.sourceDirectories.push(config.root);
    config.inspectDependencies = (file) =>
      path.basename(file) === APM_FILTER_TOOL ? ['MSVCP140.dll', 'kernel32.dll'] : [];
    const audit = stageWindowsTools({
      ...config,
      includeCapture: true,
      captureProvenance: { source: 'capture fixture' },
      includeApmFilter: true,
      apmFilterProvenance: { architecture: 'x64', binarySha256: 'a'.repeat(64) },
      verifyTools: (directory) =>
        expect(existsSync(path.join(directory, APM_FILTER_TOOL))).toBe(true),
    });

    expect(audit.files.filter((file) => file.name.endsWith('.exe'))).toHaveLength(8);
    expect(audit.dependencyEdges).toContainEqual(
      expect.objectContaining({
        from: APM_FILTER_TOOL,
        dependency: 'MSVCP140.dll',
        resolution: 'bundle',
      }),
    );
    expect(
      JSON.parse(readFileSync(path.join(config.outputDir, 'PROVENANCE.json'), 'utf8')).sources
        .apmFilter,
    ).toEqual({ architecture: 'x64', binarySha256: 'a'.repeat(64) });
  });

  it('requires the capture slice and helper provenance when staging the echo helper', () => {
    const config = fixture();
    expect(() => stageWindowsTools({ ...config, includeApmFilter: true })).toThrow(
      /requires the complete slice-3/,
    );
    expect(() =>
      stageWindowsTools({
        ...config,
        includeCapture: true,
        captureProvenance: {},
        includeApmFilter: true,
      }),
    ).toThrow(/echo helper source provenance is required/);
  });

  it('fails when a required tool is missing', () => {
    const config = fixture();
    delete config.toolSources['ffprobe.exe'];
    expect(() => stageWindowsTools({ ...config, verifyTools: () => {} })).toThrow(
      /missing required tool ffprobe\.exe/,
    );
  });

  it('fails closed when a non-system DLL is absent, even if Windows has that name', () => {
    const config = fixture();
    rmSync(path.join(config.sourceDirectories[0], 'msvcp140.dll'));
    writeFileSync(path.join(config.system32Path, 'msvcp140.dll'), 'system copy');
    expect(() => stageWindowsTools({ ...config, verifyTools: () => {} })).toThrow(
      /cannot locate non-system dependency MSVCP140\.dll/,
    );
  });

  it('rejects an MSVC runtime DLL that does not match its pinned hash', () => {
    const config = fixture();
    writeFileSync(path.join(config.sourceDirectories[0], 'msvcp140.dll'), 'unexpected runtime');
    expect(() => stageWindowsTools({ ...config, verifyTools: () => {} })).toThrow(
      /MSVC runtime hash mismatch for MSVCP140\.dll/,
    );
  });

  it('preserves and rejects a non-empty output directory', () => {
    const config = fixture();
    mkdirSync(config.outputDir, { recursive: true });
    const sentinel = path.join(config.outputDir, 'keep.txt');
    writeFileSync(sentinel, 'preserve');
    expect(() => stageWindowsTools({ ...config, verifyTools: () => {} })).toThrow(
      /refusing to overwrite non-empty staging directory/,
    );
    expect(readFileSync(sentinel, 'utf8')).toBe('preserve');
  });
});
