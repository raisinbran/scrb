#!/usr/bin/env node
// Stage the six non-capture Windows runtime tools, their non-system DLL closure,
// license texts, and a hash/provenance report into electron-builder's bin folder.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

export const REQUIRED_TOOLS = [
  'whisper-cli.exe',
  'whisper-server.exe',
  'whisper-vad-speech-segments.exe',
  'scrb-sherpa.exe',
  'ffmpeg.exe',
  'ffprobe.exe',
];
export const CAPTURE_TOOL = 'scrb-capture.exe';
export const APM_FILTER_TOOL = 'scrb-apm-filter.exe';
/** Vulkan builds of the two whisper tools, staged beside the processor builds. */
export const GPU_TOOLS = ['whisper-cli-gpu.exe', 'whisper-server-gpu.exe'];
/** The Vulkan loader comes with the graphics driver; without it only the GPU tools fail to start. */
const VULKAN_LOADER = 'vulkan-1.dll';

export const PINNED_INPUT_HASHES = {
  'ffmpeg.exe': 'e41cab268e561618eacd9b9190134464f87eded52327bdb0d2a4576b220ec030',
  'ffprobe.exe': '513f4f5071c162eb9e2084008a9345b67a47067ea12a2c1ae75ecd489d369506',
  'onnxruntime.dll': '422d776ab0e3218260f7f628fcb84606aaa5c21116f720c8619a6da5e0b2e0f9',
  'onnxruntime_providers_shared.dll':
    '0190137dee4933261c065c5d030c3568a68c7aa43cad942b4726a07011738bc2',
  'sherpa-onnx-c-api.dll': '71728fb12b3a15a9ab7c4961fceafc6dd802f7fc038f461f5ea59e07d7104bec',
};

export const PINNED_MSVC_RUNTIME_HASHES = {
  'msvcp140.dll': '0f885b509a685d2bbfa652fed26b5fb31d88fbdab0a978c641d1c7b8aa460aa9',
  'msvcp140_1.dll': 'bfad5aef4c63a669e3c140655cdfdf395b6c979b400a447bd5dcb65ed8826c3d',
  'vcomp140.dll': '55aba23cdcd6484fbb06f4155b8ca75adfce7a881f10afd0c49457165e677164',
  'vcruntime140.dll': 'd5e4d9a3e835fa679450145d6a7d94e36573a509317111904d9b3712c30d9066',
  'vcruntime140_1.dll': '1f2d41c4aa5db0bc33ebf7b66d72943a817d7ce6cbe880502a9403823633093f',
};

export const PUBLIC_FFMPEG_ARCHIVE_SHA256 =
  '7f607a00dd0d28a729d5a4811205812eef01cf6ef6155025febb6f36a9062d52';
export const PUBLIC_OPUS_ARCHIVE_SHA256 =
  '6ffcb593207be92584df15b32466ed64bbec99109f007c82205f0194572411a1';
export const SHERPA_RELEASE_SHA256 =
  '11fd6a50b97eed38b54fb16d8219f49b16aa7f6a8e43a042316469ef47652e82';
export const WHISPER_COMMIT = '284029c07012d2000941a08d38a31ffb71f4734e';
export const SHERPA_COMMIT = 'af2d8d81dbfa61c4cea4c568da78f3982edca005';
export const VULKAN_BUILD_PINS = {
  vulkanHeadersCommit: 'b5c8f996196ba4aa6d8f97e52b5d3b6e70f7e4e2',
  vulkanLoaderCommit: '32fcb949e253cbeb40cda7ea76122b492db579ae',
  spirvHeadersCommit: '04f10f650d514df88b76d25e83db360142c7b174',
  shadercCommit: 'd5f08ae5c5a9a45165578445cbd0f9adf0223448',
};

const MSVC_RUNTIME = /^(msvcp|vcruntime|vcomp)\d.*\.dll$/i;
const API_SET = /^(api|ext)-ms-win-.*\.dll$/i;
export const CAPTURE_COMPILE_FLAGS = '/O2 /MD /std:c++17';

export const digest = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const key = (name) => name.toLowerCase();

export function digestSourceTree(directory) {
  const files = [];
  const visit = (current) => {
    for (const name of readdirSync(current).sort()) {
      const file = path.join(current, name);
      const info = statSync(file);
      if (info.isDirectory()) visit(file);
      else if (info.isFile()) files.push(file);
    }
  };
  visit(directory);
  const hash = createHash('sha256');
  for (const file of files.sort()) {
    hash.update(path.relative(directory, file).replaceAll('\\', '/'));
    hash.update('\0');
    hash.update(readFileSync(file));
  }
  return hash.digest('hex');
}

export function parseDumpbinDependencies(output) {
  return [...output.matchAll(/^\s*([\w.+-]+\.dll)\s*$/gim)].map((match) => match[1]);
}

export function parseDumpbinArchitecture(output) {
  return output.match(/^\s*[0-9a-f]{1,4}\s+machine\s+\(([^)]+)\)/im)?.[1].toLowerCase();
}

function findFile(name, directories) {
  for (const directory of directories) {
    const candidate = path.join(directory, name);
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
    if (existsSync(directory)) {
      const caseInsensitiveMatch = readdirSync(directory).find((entry) => key(entry) === key(name));
      if (caseInsensitiveMatch) {
        const matchedPath = path.join(directory, caseInsensitiveMatch);
        if (statSync(matchedPath).isFile()) return matchedPath;
      }
    }
  }
  return undefined;
}

function systemDependency(name, system32Path) {
  return API_SET.test(name) || Boolean(findFile(name, [system32Path]));
}

function copyWithoutCollision(source, destination, sourcesByName) {
  // By staged name: the GPU builds are renamed copies of files with the processor builds' names.
  const basename = path.basename(destination);
  const hash = digest(source);
  const prior = sourcesByName.get(key(basename));
  if (prior && prior.hash !== hash) {
    throw new Error(`conflicting DLLs named ${basename}: ${prior.source} and ${source}`);
  }
  sourcesByName.set(key(basename), { source, hash });
  if (existsSync(destination)) {
    if (digest(destination) !== hash) throw new Error(`staged file collision: ${destination}`);
  } else {
    copyFileSync(source, destination);
  }
  return hash;
}

export function stageWindowsTools({
  outputDir,
  toolSources,
  includeCapture = false,
  captureProvenance,
  includeApmFilter = false,
  apmFilterProvenance,
  includeGpu = false,
  sourceDirectories,
  system32Path,
  inspectDependencies,
  pinnedRuntimeHashes = {},
  additionalFiles = [],
  verifyTools,
  provenance,
  noticesPath,
  licensesDirectory,
}) {
  if (includeApmFilter && !includeCapture) {
    throw new Error('scrb-apm-filter.exe requires the complete slice-3 capture tool set');
  }
  const requiredTools = [
    ...REQUIRED_TOOLS,
    ...(includeCapture ? [CAPTURE_TOOL] : []),
    ...(includeApmFilter ? [APM_FILTER_TOOL] : []),
    ...(includeGpu ? GPU_TOOLS : []),
  ];
  if (includeCapture && !captureProvenance) {
    throw new Error('capture source provenance is required when staging scrb-capture.exe');
  }
  if (includeApmFilter && !apmFilterProvenance) {
    throw new Error('echo helper source provenance is required when staging scrb-apm-filter.exe');
  }
  for (const name of requiredTools) {
    const source = toolSources[name];
    if (!source || !existsSync(source) || !statSync(source).isFile()) {
      throw new Error(`missing required tool ${name}: ${source ?? '(no source path)'}`);
    }
  }
  if (!system32Path) throw new Error('System32 directory is required for DLL classification');
  if (!outputDir) throw new Error('output directory is required');

  const out = path.resolve(outputDir);
  if (existsSync(out) && readdirSync(out).length > 0) {
    throw new Error(`refusing to overwrite non-empty staging directory: ${out}`);
  }
  mkdirSync(out, { recursive: true });

  const searchDirs = [...new Set(sourceDirectories.map((dir) => path.resolve(dir)))];
  const sourceByName = new Map();
  const queue = [];
  const edges = [];
  const systemDlls = new Set();

  for (const name of requiredTools) {
    const source = path.resolve(toolSources[name]);
    const destination = path.join(out, name);
    const hash = copyWithoutCollision(source, destination, sourceByName);
    queue.push({ name, source, destination, hash, executable: true });
  }
  for (const source of additionalFiles) {
    if (!existsSync(source) || !statSync(source).isFile()) {
      throw new Error(`missing required runtime DLL: ${source}`);
    }
    const destination = path.join(out, path.basename(source));
    const hash = copyWithoutCollision(source, destination, sourceByName);
    queue.push({ name: path.basename(source), source, destination, hash, executable: false });
  }

  const visited = new Set();
  while (queue.length > 0) {
    const item = queue.shift();
    const identity = `${key(path.basename(item.destination))}:${item.hash}`;
    if (visited.has(identity)) continue;
    visited.add(identity);

    for (const dependency of inspectDependencies(item.source)) {
      const dependencyKey = key(dependency);
      if (API_SET.test(dependency)) {
        systemDlls.add(dependency);
        edges.push({
          from: path.basename(item.destination),
          dependency,
          resolution: 'Windows API set',
        });
        continue;
      }

      if (dependencyKey === VULKAN_LOADER && GPU_TOOLS.includes(path.basename(item.destination))) {
        systemDlls.add(dependency);
        edges.push({
          from: path.basename(item.destination),
          dependency,
          resolution: 'Vulkan loader from the graphics driver',
        });
        continue;
      }

      const existing = readdirSync(out).find((name) => key(name) === dependencyKey);
      if (existing) {
        const staged = path.join(out, existing);
        const sourceRecord = sourceByName.get(dependencyKey);
        if (sourceRecord && digest(staged) !== sourceRecord.hash) {
          throw new Error(`staged DLL hash changed during dependency walk: ${existing}`);
        }
        edges.push({
          from: path.basename(item.destination),
          dependency,
          resolution: 'bundle',
          stagedAs: existing,
        });
        if (!visited.has(`${dependencyKey}:${digest(staged)}`)) {
          queue.push({
            name: existing,
            source: staged,
            destination: staged,
            hash: digest(staged),
            executable: false,
          });
        }
        continue;
      }

      const source = findFile(dependency, searchDirs);
      if (!source) {
        if (!MSVC_RUNTIME.test(dependency) && systemDependency(dependency, system32Path)) {
          systemDlls.add(dependency);
          edges.push({ from: path.basename(item.destination), dependency, resolution: 'System32' });
          continue;
        }
        throw new Error(
          `cannot locate non-system dependency ${dependency} needed by ${item.source}`,
        );
      }

      if (MSVC_RUNTIME.test(dependency)) {
        const expectedHash = pinnedRuntimeHashes[dependencyKey];
        if (!expectedHash) {
          throw new Error(`MSVC runtime dependency has no pinned hash: ${dependency}`);
        }
        const actualHash = digest(source);
        if (actualHash !== expectedHash) {
          throw new Error(
            `MSVC runtime hash mismatch for ${dependency}: expected ${expectedHash}, got ${actualHash}`,
          );
        }
      }

      const destination = path.join(out, dependency);
      const hash = copyWithoutCollision(source, destination, sourceByName);
      edges.push({
        from: path.basename(item.destination),
        dependency,
        resolution: 'bundle',
        stagedAs: dependency,
      });
      queue.push({ name: dependency, source, destination, hash, executable: false });
    }
  }

  const files = readdirSync(out)
    .filter((name) => /\.(exe|dll)$/i.test(name))
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({ name, sha256: digest(path.join(out, name)) }));
  const licenseOut = path.join(out, 'licenses');
  mkdirSync(licenseOut);
  if (!existsSync(noticesPath)) throw new Error(`missing third-party notices: ${noticesPath}`);
  copyFileSync(noticesPath, path.join(out, 'THIRD_PARTY_NOTICES.md'));
  if (!existsSync(licensesDirectory))
    throw new Error(`missing license directory: ${licensesDirectory}`);
  for (const name of readdirSync(licensesDirectory).sort()) {
    const source = path.join(licensesDirectory, name);
    if (statSync(source).isFile()) copyFileSync(source, path.join(licenseOut, name));
  }

  const audit = {
    schemaVersion: 1,
    files,
    dependencyEdges: edges,
    systemDependencies: [...systemDlls].sort((a, b) => a.localeCompare(b)),
  };
  writeFileSync(path.join(out, 'DEPENDENCY-AUDIT.json'), `${JSON.stringify(audit, null, 2)}\n`);
  const manifest = {
    schemaVersion: 1,
    generatedAtUtc: new Date().toISOString(),
    sources: provenance,
    stagedFiles: files,
    licenseFiles: [
      'THIRD_PARTY_NOTICES.md',
      ...readdirSync(licenseOut).map((name) => `licenses/${name}`),
    ],
    systemDependencies: audit.systemDependencies,
  };
  if (includeCapture) manifest.sources.capture = captureProvenance;
  if (includeApmFilter) manifest.sources.apmFilter = apmFilterProvenance;
  writeFileSync(path.join(out, 'PROVENANCE.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  verifyTools(out, system32Path);
  return audit;
}

function runFile(file, args, { cwd, system32Path }) {
  const result = spawnSync(file, args, {
    cwd,
    env: { ...process.env, PATH: system32Path },
    encoding: 'utf8',
    timeout: 15_000,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return {
    status: result.status,
    output: `${result.stdout ?? ''}${result.stderr ?? ''}`,
    error: result.error?.message,
  };
}

export function verifyStagedTools(outputDir, system32Path, run = runFile) {
  const bin = path.resolve(outputDir);
  const cases = [
    ['whisper-cli.exe', ['--version'], 0, /whisper\.cpp version: 1\.9\.5-dev/i],
    ['whisper-server.exe', ['--help'], 0, /usage:/i],
    ['whisper-vad-speech-segments.exe', ['--help'], 0, /usage:/i],
    ['scrb-sherpa.exe', [], 2, /usage: scrb-sherpa/i],
    ['ffmpeg.exe', ['-version'], 0, /ffmpeg version 9\.0/i],
    ['ffprobe.exe', ['-version'], 0, /ffprobe version 9\.0/i],
  ];
  // Build machines without a graphics driver cannot start these; the imports were still audited.
  if (existsSync(path.join(system32Path, VULKAN_LOADER))) {
    for (const [name, args, output] of [
      ['whisper-cli-gpu.exe', ['--version'], /whisper\.cpp version: 1\.9\.5-dev/i],
      ['whisper-server-gpu.exe', ['--help'], /usage:/i],
    ]) {
      if (existsSync(path.join(bin, name))) cases.push([name, args, 0, output]);
    }
  }
  for (const [name, args, expectedStatus, expectedOutput] of cases) {
    const result = run(path.join(bin, name), args, { cwd: bin, system32Path });
    if (result.status !== expectedStatus || !expectedOutput.test(result.output)) {
      throw new Error(
        `${name} failed staged smoke (exit ${result.status}): ${result.error ?? result.output}`,
      );
    }
  }

  const ffmpegConfig = run(path.join(bin, 'ffmpeg.exe'), ['-buildconf'], {
    cwd: bin,
    system32Path,
  });
  const ffmpegLicense = run(path.join(bin, 'ffmpeg.exe'), ['-L'], { cwd: bin, system32Path });
  if (
    ffmpegConfig.status !== 0 ||
    !ffmpegConfig.output.includes('--disable-network') ||
    !ffmpegConfig.output.includes('--enable-static') ||
    /--enable-(gpl|nonfree)/i.test(ffmpegConfig.output) ||
    ffmpegLicense.status !== 0 ||
    !/GNU Lesser General Public\s+License/i.test(ffmpegLicense.output)
  ) {
    throw new Error(
      'ffmpeg build configuration does not match the verified LGPL/no-network profile',
    );
  }
  return { verifiedToolCount: cases.length, path: system32Path };
}

function parseArguments(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i += 1) {
    const name = argv[i];
    if (!name.startsWith('--') || !argv[i + 1]) throw new Error(`invalid argument: ${name}`);
    const key = name.slice(2);
    if (key === 'runtime-dir') (options.runtimeDirs ??= []).push(path.resolve(argv[++i]));
    else options[key] = path.resolve(argv[++i]);
  }
  return options;
}

function requiredPath(options, name) {
  const value = options[name];
  if (!value || !existsSync(value)) throw new Error(`missing --${name} path`);
  return value;
}

function sha256Matches(file, expected, label) {
  const actual = digest(file);
  if (actual !== expected)
    throw new Error(`${label} SHA-256 mismatch: expected ${expected}, got ${actual}`);
  return actual;
}

const APM_FILTER_TOOLCHAIN =
  'meson + MSVC x64 via native/apm-filter/build.cmd; static WebRTC/Abseil; /MD';

export function gitHead(directory) {
  return execFileSync('git', ['-C', directory, 'rev-parse', '--verify', 'HEAD'], {
    encoding: 'utf8',
  }).trim();
}

export function createCaptureBuildManifest({
  repositoryHead,
  sourceFileCommit,
  captureBinary,
  captureSource,
  buildScript,
  opusSourceCommit,
  opusLibrary,
}) {
  return {
    schemaVersion: 1,
    generatedAtUtc: new Date().toISOString(),
    repositoryHeadAtBuild: repositoryHead,
    sourceFileCommit,
    sourceTreeSha256: digestSourceTree(captureSource),
    captureBinarySha256: digest(captureBinary),
    buildScriptSha256: digest(buildScript),
    opusSourceCommit,
    opusLibrarySha256: digest(opusLibrary),
    compileFlags: CAPTURE_COMPILE_FLAGS,
  };
}

export function validateCaptureBuildManifest(
  manifest,
  { captureBinary, captureSource, buildScript, sourceFileCommit, opusSourceCommit, opusLibrary },
) {
  if (!manifest || manifest.schemaVersion !== 1) {
    throw new Error('capture build manifest is missing or has an unsupported schema');
  }
  const expected = {
    sourceFileCommit,
    sourceTreeSha256: digestSourceTree(captureSource),
    captureBinarySha256: digest(captureBinary),
    buildScriptSha256: digest(buildScript),
    opusSourceCommit,
    opusLibrarySha256: digest(opusLibrary),
    compileFlags: CAPTURE_COMPILE_FLAGS,
  };
  for (const [field, value] of Object.entries(expected)) {
    if (manifest[field] !== value) {
      throw new Error(`capture build manifest ${field} does not match the current build inputs`);
    }
  }
  return manifest;
}

export function createApmFilterBuildManifest({
  repositoryHead,
  sourceFileCommit,
  helperBinary,
  helperSource,
  mesonBuild,
  buildScript,
  webrtcSourceCommit,
}) {
  return {
    schemaVersion: 1,
    generatedAtUtc: new Date().toISOString(),
    repositoryHeadAtBuild: repositoryHead,
    sourceFileCommit,
    sourceSha256: digest(helperSource),
    mesonBuildSha256: digest(mesonBuild),
    buildScriptSha256: digest(buildScript),
    binarySha256: digest(helperBinary),
    webrtcSourceCommit,
    toolchain: APM_FILTER_TOOLCHAIN,
  };
}

export function validateApmFilterBuildManifest(
  manifest,
  { helperBinary, helperSource, mesonBuild, buildScript, sourceFileCommit, webrtcSourceCommit },
) {
  if (!manifest || manifest.schemaVersion !== 1) {
    throw new Error('echo helper build manifest is missing or has an unsupported schema');
  }
  const expected = {
    sourceFileCommit,
    sourceSha256: digest(helperSource),
    mesonBuildSha256: digest(mesonBuild),
    buildScriptSha256: digest(buildScript),
    binarySha256: digest(helperBinary),
    webrtcSourceCommit,
    toolchain: APM_FILTER_TOOLCHAIN,
  };
  for (const [field, value] of Object.entries(expected)) {
    if (manifest[field] !== value) {
      throw new Error(
        `echo helper build manifest ${field} does not match the current build inputs`,
      );
    }
  }
  if (!/^[a-f0-9]{40}$/i.test(manifest.repositoryHeadAtBuild ?? '')) {
    throw new Error('echo helper build manifest has no valid repositoryHeadAtBuild');
  }
  return manifest;
}

function sourceFileCommit(repo) {
  return execFileSync(
    'git',
    ['-C', repo, 'log', '-1', '--format=%H', '--', 'native/windows-capture/src/main.cpp'],
    { encoding: 'utf8' },
  ).trim();
}

function dumpbinInspector(dumpbin) {
  return (file) => {
    const output = execFileSync(dumpbin, ['/nologo', '/dependents', file], {
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return parseDumpbinDependencies(output);
  };
}

function main() {
  if (process.platform !== 'win32') throw new Error('stage-win-tools.mjs must run on Windows');
  const options = parseArguments(process.argv.slice(2));
  const repo = options.repo ? path.resolve(options.repo) : process.cwd();
  if (!options.out) throw new Error('missing --out path');
  const out = path.resolve(options.out);
  // This public-source path is restricted to an explicit protected producer dispatch.
  // The historic local W10 hashes remain the default for every other caller.
  const hostedEvidencePath = options['hosted-source-evidence'];
  let hosted = null;
  if (hostedEvidencePath) {
    if (
      process.env.GITHUB_ACTIONS !== 'true' ||
      process.env.GITHUB_JOB !== 'verified-installer-producer' ||
      process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
      process.env.RUNNER_ENVIRONMENT !== 'github-hosted' ||
      process.env.GITHUB_REPOSITORY !== 'raisinbran/scrb' ||
      !/^[a-f0-9]{40}$/.test(process.env.GITHUB_SHA ?? '') ||
      gitHead(repo) !== process.env.GITHUB_SHA
    ) {
      throw new Error('Hosted-source staging requires an exact trusted producer dispatch');
    }
    hosted = JSON.parse(readFileSync(requiredPath(options, 'hosted-source-evidence'), 'utf8'));
    if (
      hosted.schemaVersion !== 1 ||
      hosted.sourceCommit !== process.env.GITHUB_SHA ||
      hosted.ffmpegArchiveSha256 !== PUBLIC_FFMPEG_ARCHIVE_SHA256 ||
      hosted.opusArchiveSha256 !== PUBLIC_OPUS_ARCHIVE_SHA256 ||
      !hosted.runtimeHashes ||
      Object.keys(hosted.runtimeHashes).length !== Object.keys(PINNED_MSVC_RUNTIME_HASHES).length ||
      !/^[0-9]+$/.test(hosted.runId ?? '') ||
      hosted.runId !== process.env.GITHUB_RUN_ID
    ) {
      throw new Error('Hosted-source build evidence is missing or from another source/run');
    }
    for (const [name, hash] of Object.entries(hosted.runtimeHashes)) {
      if (!(name in PINNED_MSVC_RUNTIME_HASHES) || !/^[a-f0-9]{64}$/.test(hash)) {
        throw new Error('Hosted runtime evidence has an invalid file/hash');
      }
    }
  }
  const whisperBin = requiredPath(options, 'whisper-bin');
  const whisperSource = requiredPath(options, 'whisper-source');
  const whisperGpuBin = options['whisper-gpu-bin']
    ? requiredPath(options, 'whisper-gpu-bin')
    : undefined;
  const sherpaBin = requiredPath(options, 'sherpa-bin');
  const sherpaLib = requiredPath(options, 'sherpa-lib');
  const ffmpegBin = requiredPath(options, 'ffmpeg-bin');
  const sherpaArchive = requiredPath(options, 'sherpa-archive');
  const dumpbin = requiredPath(options, 'dumpbin');
  const captureBin = options['capture-bin'] ? requiredPath(options, 'capture-bin') : undefined;
  const includeCapture = Boolean(captureBin);
  const apmFilterBin = options['apm-filter-bin']
    ? requiredPath(options, 'apm-filter-bin')
    : undefined;
  const includeApmFilter = Boolean(apmFilterBin);
  if (includeApmFilter && !includeCapture) {
    throw new Error('--apm-filter-bin requires --capture-bin for the complete slice-3 tool set');
  }
  const captureSource = path.join(repo, 'native', 'windows-capture');
  const expectedCaptureBin = path.join(captureSource, 'build', 'bin', CAPTURE_TOOL);
  if (includeCapture && path.resolve(captureBin) !== path.resolve(expectedCaptureBin)) {
    throw new Error(`capture helper must be built by this checkout at ${expectedCaptureBin}`);
  }
  const apmFilterSource = path.join(repo, 'native', 'apm-filter');
  const expectedApmFilterBin = path.join(apmFilterSource, 'build', APM_FILTER_TOOL);
  if (includeApmFilter && path.resolve(apmFilterBin) !== path.resolve(expectedApmFilterBin)) {
    throw new Error(`echo helper must be built by this checkout at ${expectedApmFilterBin}`);
  }
  const runtimeDirs = options.runtimeDirs ?? [];
  if (runtimeDirs.length === 0 || runtimeDirs.some((directory) => !existsSync(directory))) {
    throw new Error(
      'provide one or more existing --runtime-dir paths for the MSVC redistributable',
    );
  }
  const whisperCommit = gitHead(whisperSource);
  if (whisperCommit !== WHISPER_COMMIT)
    throw new Error(`unexpected whisper.cpp source commit: ${whisperCommit}`);
  const sherpaArchiveSha = sha256Matches(
    sherpaArchive,
    SHERPA_RELEASE_SHA256,
    'sherpa-onnx release archive',
  );
  for (const [name, expected] of Object.entries(PINNED_INPUT_HASHES)) {
    const source = name.startsWith('ff') ? path.join(ffmpegBin, name) : path.join(sherpaLib, name);
    if (hosted && name.startsWith('ff')) {
      if (digest(source) !== hosted.ffmpegBinaries?.[name]) {
        throw new Error('Hosted FFmpeg differs from its source-build evidence: ' + name);
      }
    } else {
      sha256Matches(source, expected, name);
    }
  }
  const system32Path = path.join(process.env.WINDIR ?? 'C:\\Windows', 'System32');
  const toolSources = Object.fromEntries(
    REQUIRED_TOOLS.map((name) => [
      name,
      path.join(
        name.startsWith('whisper-')
          ? whisperBin
          : name === 'scrb-sherpa.exe'
            ? sherpaBin
            : ffmpegBin,
        name,
      ),
    ]),
  );
  if (includeCapture) toolSources[CAPTURE_TOOL] = captureBin;
  if (includeApmFilter) toolSources[APM_FILTER_TOOL] = apmFilterBin;
  if (whisperGpuBin) {
    for (const name of GPU_TOOLS) {
      toolSources[name] = path.join(whisperGpuBin, name.replace('-gpu', ''));
    }
  }
  const sherpaSource = path.join(repo, 'packages', 'transcription', 'native', 'scrb-sherpa.cpp');
  const provenance = {
    operatingSystemBuild: os.release(),
    whisper: { version: '1.9.5-dev', commit: whisperCommit, license: 'MIT' },
    ...(whisperGpuBin ? { whisperGpu: { backend: 'Vulkan', ...VULKAN_BUILD_PINS } } : {}),
    sherpaOnnx: {
      version: '2.0.1',
      sourceCommit: SHERPA_COMMIT,
      releaseArchiveSha256: sherpaArchiveSha,
      license: 'Apache-2.0',
    },
    onnxRuntime: { version: '1.28.2', license: 'MIT' },
    scrbSherpa: {
      source: 'packages/transcription/native/scrb-sherpa.cpp',
      sha256: digest(sherpaSource),
    },
    ffmpeg: {
      version: '9.0',
      sha256: {
        ffmpeg: hosted ? hosted.ffmpegBinaries['ffmpeg.exe'] : PINNED_INPUT_HASHES['ffmpeg.exe'],
        ffprobe: hosted ? hosted.ffmpegBinaries['ffprobe.exe'] : PINNED_INPUT_HASHES['ffprobe.exe'],
      },
      license: 'LGPL-2.1-or-later',
      opus: { version: '1.6.1', license: 'BSD-3-Clause' },
      profile: 'static; file/pipe protocols; network, GPL and nonfree disabled',
    },
    msvcRedistributable: {
      redistVersion: hosted ? 'hosted Authenticode-verified Microsoft' : '14.44.35112',
      dllFileVersion: hosted ? 'recorded per signed runtime' : '14.44.35211.0',
      architecture: 'x64',
      dllSha256: hosted ? hosted.runtimeHashes : PINNED_MSVC_RUNTIME_HASHES,
      license: 'Microsoft Visual C++ Redistributable',
    },
    ...(hosted
      ? {
          hostedSourceBuild: {
            sourceCommit: hosted.sourceCommit,
            runId: hosted.runId,
            ffmpegArchiveSha256: PUBLIC_FFMPEG_ARCHIVE_SHA256,
            opusArchiveSha256: PUBLIC_OPUS_ARCHIVE_SHA256,
          },
        }
      : {}),
  };
  let captureProvenance;
  if (includeCapture) {
    const captureHeaders = execFileSync(dumpbin, ['/nologo', '/headers', captureBin], {
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const architecture = parseDumpbinArchitecture(captureHeaders);
    if (architecture !== 'x64') {
      throw new Error(
        `capture helper must be an x64 executable; dumpbin reports ${architecture ?? 'unknown'}`,
      );
    }
    const captureSrc = path.join(captureSource, 'src');
    const opusSource = path.join(captureSource, 'third_party', 'opus');
    const opusLibrary = path.join(captureSource, 'build', 'opus', 'Release', 'opus.lib');
    const opusFetchScript = readFileSync(
      path.join(captureSource, 'scripts', 'fetch-opus.ps1'),
      'utf8',
    );
    const pinnedOpusCommit = opusFetchScript.match(/\$commit\s*=\s*'([a-f0-9]{40})'/i)?.[1];
    if (!pinnedOpusCommit)
      throw new Error('capture build does not identify its pinned libopus commit');
    const opusCommit = gitHead(opusSource);
    if (opusCommit !== pinnedOpusCommit) {
      throw new Error(`unexpected libopus source commit: ${opusCommit}`);
    }
    if (!existsSync(opusLibrary) || !statSync(opusLibrary).isFile()) {
      throw new Error(`capture helper is missing its built libopus input: ${opusLibrary}`);
    }
    const buildManifestPath = path.join(captureSource, 'build', 'capture-build-manifest.json');
    if (!existsSync(buildManifestPath)) {
      throw new Error(`capture helper build manifest is missing: ${buildManifestPath}`);
    }
    const buildManifest = validateCaptureBuildManifest(
      JSON.parse(readFileSync(buildManifestPath, 'utf8')),
      {
        captureBinary: captureBin,
        captureSource: captureSrc,
        buildScript: path.join(captureSource, 'build.cmd'),
        sourceFileCommit: sourceFileCommit(repo),
        opusSourceCommit: opusCommit,
        opusLibrary,
      },
    );
    captureProvenance = {
      architecture,
      ...buildManifest,
      buildManifestSha256: digest(buildManifestPath),
      runtimePolicy: 'MSVC /MD; required runtime DLLs are staged only by pinned SHA-256',
    };
  }
  let apmFilterProvenance;
  if (includeApmFilter) {
    const helperHeaders = execFileSync(dumpbin, ['/nologo', '/headers', apmFilterBin], {
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const architecture = parseDumpbinArchitecture(helperHeaders);
    const webrtcSource = path.join(apmFilterSource, 'subprojects', 'webrtc-audio-processing');
    const webrtcCommit = gitHead(webrtcSource);
    const wrap = readFileSync(
      path.join(apmFilterSource, 'subprojects', 'webrtc-audio-processing.wrap'),
      'utf8',
    );
    const pinnedWebrtcCommit = wrap.match(/^revision\s*=\s*([a-f0-9]{40})$/im)?.[1];
    if (architecture !== 'x64' || !pinnedWebrtcCommit || webrtcCommit !== pinnedWebrtcCommit) {
      throw new Error('echo helper must be x64 and built from the pinned WebRTC source revision');
    }
    const apmManifestPath = path.join(apmFilterSource, 'build', 'apm-filter-build-manifest.json');
    if (!existsSync(apmManifestPath)) {
      throw new Error(`echo helper build manifest is missing: ${apmManifestPath}`);
    }
    const apmManifest = validateApmFilterBuildManifest(
      JSON.parse(readFileSync(apmManifestPath, 'utf8')),
      {
        helperBinary: apmFilterBin,
        helperSource: path.join(apmFilterSource, 'apm_filter.cpp'),
        mesonBuild: path.join(apmFilterSource, 'meson.build'),
        buildScript: path.join(apmFilterSource, 'build.cmd'),
        sourceFileCommit: execFileSync(
          'git',
          ['-C', repo, 'log', '-1', '--format=%H', '--', 'native/apm-filter/apm_filter.cpp'],
          { encoding: 'utf8' },
        ).trim(),
        webrtcSourceCommit: webrtcCommit,
      },
    );
    apmFilterProvenance = {
      architecture,
      repositoryHeadAtBuild: apmManifest.repositoryHeadAtBuild,
      sourceFileCommit: apmManifest.sourceFileCommit,
      sourceSha256: apmManifest.sourceSha256,
      mesonBuildSha256: apmManifest.mesonBuildSha256,
      buildScriptSha256: apmManifest.buildScriptSha256,
      binarySha256: apmManifest.binarySha256,
      webrtcSourceCommit: apmManifest.webrtcSourceCommit,
      buildManifestSha256: digest(apmManifestPath),
      toolchain: apmManifest.toolchain,
      runtimePolicy: 'Static WebRTC and Abseil; MSVC /MD runtime DLLs staged by pinned SHA-256',
      license: 'BSD-3-Clause',
    };
  }

  const audit = stageWindowsTools({
    outputDir: out,
    toolSources,
    includeCapture,
    captureProvenance,
    includeApmFilter,
    apmFilterProvenance,
    includeGpu: Boolean(whisperGpuBin),
    sourceDirectories: [
      ...runtimeDirs,
      sherpaLib,
      whisperBin,
      ffmpegBin,
      sherpaBin,
      ...(includeCapture ? [path.dirname(captureBin)] : []),
      ...(includeApmFilter ? [path.dirname(apmFilterBin)] : []),
    ],
    system32Path,
    inspectDependencies: dumpbinInspector(dumpbin),
    pinnedRuntimeHashes: hosted ? hosted.runtimeHashes : PINNED_MSVC_RUNTIME_HASHES,
    additionalFiles: [path.join(sherpaLib, 'onnxruntime_providers_shared.dll')],
    verifyTools: (directory, system32) => verifyStagedTools(directory, system32),
    provenance,
    noticesPath: path.join(repo, 'packages', 'transcription', 'THIRD_PARTY_NOTICES.md'),
    licensesDirectory: path.join(repo, 'packages', 'transcription', 'licenses', 'windows'),
  });
  process.stdout.write(
    `Staged ${REQUIRED_TOOLS.length + Number(includeCapture) + Number(includeApmFilter)} tools and ${audit.files.length - REQUIRED_TOOLS.length - Number(includeCapture) - Number(includeApmFilter)} DLLs in ${out}; six known-tool smoke checks passed with PATH limited to ${system32Path}${includeCapture ? '; capture helper dependencies were audited without executing the helper' : ''}${includeApmFilter ? ' and echo helper dependencies were audited without executing the helper' : ''}.\n`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
