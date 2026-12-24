// @vitest-environment node
import { mkdtemp, mkdir, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildResult, writeCheckResult } from '@scrb/app-core';
import {
  checkResultFile,
  currentFingerprint,
  checkIsStale,
  loadCheckChoice,
  toolAndModelIdentity,
} from './performance-profile.ts';

describe('performance profile', () => {
  let dir: string;
  let config: string;
  let tool: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'scrb-profile-'));
    tool = path.join(dir, 'whisper-cli');
    const model = path.join(dir, 'model.bin');
    await writeFile(tool, 'tool v1');
    await writeFile(model, 'model v1');
    config = path.join(dir, 'config.json');
    await writeFile(
      config,
      JSON.stringify({ tools: { whisperCli: tool }, models: { speechFinal: model } }),
    );
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('changes the tool identity when a tool file changes, and not otherwise', async () => {
    const a = await toolAndModelIdentity(config);
    expect(await toolAndModelIdentity(config)).toEqual(a);
    await writeFile(tool, 'tool v2, longer');
    const b = await toolAndModelIdentity(config);
    expect(b.toolVersions).not.toBe(a.toolVersions);
    expect(b.modelVersions).toBe(a.modelVersions);
    await utimes(tool, new Date(0), new Date(1000));
    expect((await toolAndModelIdentity(config)).toolVersions).not.toBe(b.toolVersions);
  });

  it('treats a missing or unreadable config as an identity that matches no saved result', async () => {
    expect(await currentFingerprint(undefined)).toBe(
      await currentFingerprint(path.join(dir, 'none.json')),
    );
  });

  it('loads a saved choice only while the fingerprint still matches', async () => {
    const userData = path.join(dir, 'userData');
    await mkdir(userData);
    expect(await loadCheckChoice(userData, config)).toBeNull();
    expect(await checkIsStale(userData, config)).toBe(false);
    const result = buildResult(await currentFingerprint(config), {
      live: [],
      quietLive: [],
      final: [{ useGpu: true, threads: 6, rtf: 0.1 }],
      sherpa: [],
      stage1TimedOut: false,
    });
    await writeCheckResult(checkResultFile(userData), result);
    expect(await loadCheckChoice(userData, config)).toEqual({
      finalThreads: 6,
      quietFinalThreads: 6,
      finalGpu: true,
    });
    expect(await checkIsStale(userData, config)).toBe(false);
    await writeFile(tool, 'a different tool build');
    expect(await loadCheckChoice(userData, config)).toBeNull();
    expect(await checkIsStale(userData, config)).toBe(true);
  });
});
