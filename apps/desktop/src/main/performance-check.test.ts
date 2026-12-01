// @vitest-environment node
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ContractError } from '@scrb/contracts';
import type { CheckResult, createTimers } from '@scrb/app-core';
import { PerformanceCheckService, readTimerSetup, summarize } from './performance-check.ts';

const result = (choice: CheckResult['choice']): CheckResult => ({
  version: 1,
  fingerprint: 'f',
  checkedAt: '2026-12-01T00:00:00.000Z',
  choice,
});

describe('summarize', () => {
  it('recommends Balanced with live text for a PC that kept up, and reports GPU and threads', () => {
    expect(summarize(result({ live: true, finalGpu: true, finalThreads: 8 }))).toEqual({
      checkedAt: '2026-12-01T00:00:00.000Z',
      outcome: 'ready',
      recommendedQuality: 'balanced',
      liveText: true,
      gpu: true,
      finalThreads: 8,
    });
  });
  it('recommends Fast with live text off for a slow PC or one that missed the live limit', () => {
    expect(summarize(result({ slow: true, live: false }))).toMatchObject({
      outcome: 'slow',
      recommendedQuality: 'fast',
      liveText: false,
      gpu: null,
      finalThreads: null,
    });
    expect(summarize(result({ live: false }))).toMatchObject({
      outcome: 'ready',
      recommendedQuality: 'fast',
      liveText: false,
    });
  });
  it('never recommends Best quality', () => {
    expect(summarize(result({ live: true })).recommendedQuality).toBe('balanced');
  });
});

describe('PerformanceCheckService', () => {
  let dir: string;
  let config: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'scrb-pcs-'));
    const f = path.join(dir, 'file');
    await writeFile(f, 'x');
    config = path.join(dir, 'config.json');
    await writeFile(
      config,
      JSON.stringify({
        tools: { whisperCli: f, sherpaSidecar: f },
        models: { speechFinal: f, speechLive: f, vad: f, segmentation: f, embedding: f },
        benchmark: { clip: f, seconds: 30 },
      }),
    );
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  const fastTimers = (() => ({
    whisper: () => Promise.resolve({ rtf: 0.2 }),
    sherpa: () => Promise.resolve({ rtf: 0.1 }),
  })) as unknown as typeof createTimers;

  const make = (over: Partial<ConstructorParameters<typeof PerformanceCheckService>[0]> = {}) => {
    const applied: unknown[] = [];
    const service = new PerformanceCheckService({
      userData: path.join(dir, 'userData'),
      configPath: () => config,
      busy: () => false,
      applied: (c) => applied.push(c),
      timers: fastTimers,
      cores: 8,
      ...over,
    });
    return { service, applied };
  };

  it('runs, saves, applies the choice and then returns the same summary from get', async () => {
    const { service, applied } = make();
    expect(await service.handlers['getPerformanceCheck']?.(undefined)).toBeNull();
    const summary = await service.handlers['runPerformanceCheck']?.(undefined);
    expect(summary).toMatchObject({ outcome: 'ready', liveText: true });
    expect(applied).toHaveLength(1);
    expect(await service.handlers['getPerformanceCheck']?.(undefined)).toEqual(summary);
  });

  it('is refused with a plain message while recording, processing or importing', async () => {
    const { service, applied } = make({ busy: () => true });
    await expect(service.handlers['runPerformanceCheck']?.(undefined)).rejects.toMatchObject({
      code: 'conflict',
    });
    expect(applied).toHaveLength(0);
  });

  it('says so when the build has no config or no clip', async () => {
    const none = make({ configPath: () => undefined });
    await expect(none.service.handlers['runPerformanceCheck']?.(undefined)).rejects.toBeInstanceOf(
      ContractError,
    );
    await writeFile(config, JSON.stringify({ tools: {}, models: {} }));
    await expect(make().service.handlers['runPerformanceCheck']?.(undefined)).rejects.toMatchObject(
      {
        code: 'notFound',
      },
    );
  });

  it('refuses a second run fired in the same tick, and cancel during setup stops the run', async () => {
    const { service, applied } = make();
    const run = () => service.handlers['runPerformanceCheck']?.(undefined);
    const outcomes = await Promise.allSettled([run(), run()]);
    expect(outcomes.map((o) => o.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(
      (outcomes.find((o) => o.status === 'rejected') as PromiseRejectedResult).reason,
    ).toMatchObject({
      code: 'conflict',
    });
    expect(applied).toHaveLength(1);

    const second = make();
    const pending = second.service.handlers['runPerformanceCheck']?.(undefined);
    second.service.cancel(); // before the setup read has finished
    await expect(pending).rejects.toMatchObject({ code: 'conflict' });
    expect(second.applied).toHaveLength(0);
  });

  it('refuses a second run while one is going, and cancel stops the first and saves nothing', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    const slowTimers = (() => ({
      whisper: async (spec: { signal?: AbortSignal }) => {
        await gate;
        return spec.signal?.aborted ? { failed: true } : { rtf: 0.2 };
      },
      sherpa: () => Promise.resolve({ rtf: 0.1 }),
    })) as unknown as typeof createTimers;
    const { service, applied } = make({ timers: slowTimers });
    const first = service.handlers['runPerformanceCheck']?.(undefined);
    const firstOutcome = first?.then(
      () => 'done',
      (e: unknown) => (e as ContractError).code,
    );
    await new Promise((r) => setTimeout(r, 10));
    await expect(service.handlers['runPerformanceCheck']?.(undefined)).rejects.toMatchObject({
      code: 'conflict',
    });
    await service.handlers['cancelPerformanceCheck']?.(undefined);
    release();
    expect(await firstOutcome).toBe('conflict');
    expect(applied).toHaveLength(0);
    expect(await service.handlers['getPerformanceCheck']?.(undefined)).toBeNull();
  });
});

describe('readTimerSetup', () => {
  it('is null for a missing file, a missing section or a missing path on disk', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'scrb-setup-'));
    expect(await readTimerSetup(path.join(dir, 'none.json'), dir)).toBeNull();
    const cfg = path.join(dir, 'c.json');
    await writeFile(cfg, JSON.stringify({ tools: { whisperCli: path.join(dir, 'gone') } }));
    expect(await readTimerSetup(cfg, dir)).toBeNull();
    await rm(dir, { recursive: true, force: true });
  });
});
