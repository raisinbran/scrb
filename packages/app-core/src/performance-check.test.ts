import { mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CHECK_VERSION,
  buildResult,
  decideChoice,
  fingerprintOf,
  readCheckResult,
  writeCheckResult,
  type FingerprintInput,
  type Measurements,
} from './performance-check.ts';
import { resolvePerformance } from './performance.ts';

const empty: Measurements = { live: [], final: [], sherpa: [], stage1TimedOut: false };
const hw = { cores: 20, memoryBytes: 32 * 1024 ** 3 };
const fp: FingerprintInput = {
  toolVersions: 't1',
  modelVersions: 'm1',
  cpuModel: 'cpu',
  cores: 20,
  memoryBytes: 32 * 1024 ** 3,
  gpuName: 'gpu',
  gpuDriver: '1.0',
};

describe('decideChoice', () => {
  it('picks the fastest final run and breaks ties toward fewer threads', () => {
    const c = decideChoice({
      ...empty,
      final: [
        { useGpu: false, threads: 4, rtf: 1.0 },
        { useGpu: false, threads: 8, rtf: 0.6 },
        { useGpu: false, threads: 12, rtf: 0.59 },
      ],
    });
    expect(c.finalThreads).toBe(8);
    expect(c.finalGpu).toBe(false);
  });

  it('uses the GPU only when it beats the best CPU run by the margin', () => {
    const cpu = { useGpu: false, threads: 8, rtf: 0.5 };
    expect(
      decideChoice({ ...empty, final: [cpu, { useGpu: true, threads: 4, rtf: 0.45 }] }).finalGpu,
    ).toBe(false);
    const c = decideChoice({ ...empty, final: [cpu, { useGpu: true, threads: 4, rtf: 0.1 }] });
    expect(c.finalGpu).toBe(true);
    expect(c.finalThreads).toBe(4);
  });

  it('turns live on at the limit and off just above it (borderline takes the lower setting)', () => {
    const run = (rtf: number) =>
      decideChoice({ ...empty, live: [{ model: 'baseline', useGpu: false, threads: 4, rtf }] });
    expect(run(0.4).live).toBe(true);
    expect(run(0.41).live).toBe(false);
  });

  it('chooses the accurate live model only when its own run passes', () => {
    const base = { model: 'baseline' as const, useGpu: false, threads: 4, rtf: 0.3 };
    expect(
      decideChoice({ ...empty, live: [base, { ...base, model: 'accurate', rtf: 0.5 }] }).liveModel,
    ).toBe('baseline');
    expect(
      decideChoice({
        ...empty,
        live: [base, { ...base, model: 'accurate', useGpu: true, rtf: 0.2 }],
      }),
    ).toMatchObject({ liveModel: 'accurate', liveGpu: true, live: true });
  });

  it('a timeout in stage 1 means slow with live off', () => {
    expect(decideChoice({ ...empty, stage1TimedOut: true })).toEqual({ slow: true, live: false });
  });

  it('a partial result decides only what it measured', () => {
    expect(decideChoice({ ...empty, sherpa: [{ threads: 6, rtf: 0.2 }] })).toEqual({
      sherpaThreads: 6,
    });
    expect(decideChoice(empty)).toEqual({});
  });

  it('ignores non-finite and non-positive timings', () => {
    const c = decideChoice({
      ...empty,
      final: [
        { useGpu: false, threads: 4, rtf: Number.NaN },
        { useGpu: false, threads: 6, rtf: 0 },
        { useGpu: false, threads: 8, rtf: 0.7 },
      ],
    });
    expect(c.finalThreads).toBe(8);
  });
});

describe('resolvePerformance with a check', () => {
  it('is unchanged without one', () => {
    expect(resolvePerformance('balanced', hw, null)).toEqual(resolvePerformance('balanced', hw));
    expect(resolvePerformance('balanced', hw, {})).toEqual(resolvePerformance('balanced', hw));
  });

  it('lifts the fixed 4-thread final pass on a big PC and keeps whole numbers in 2 to 8', () => {
    const p = resolvePerformance('balanced', hw, {
      finalThreads: 20,
      sherpaThreads: 1,
      liveThreads: 6,
    });
    expect(p.finalThreads).toBe(8);
    expect(p.sherpaThreads).toBe(2);
    expect(p.liveThreads).toBe(6);
  });

  it('Fast keeps live off, halves the measured threads and ignores GPU and model choices', () => {
    const p = resolvePerformance('fast', hw, {
      finalThreads: 8,
      finalGpu: true,
      live: true,
      liveGpu: true,
      liveModel: 'accurate',
    });
    expect(p).toEqual({ live: false, liveThreads: 2, finalThreads: 4 });
  });

  it('the accurate live model is for Best quality only', () => {
    const c = { live: true, liveModel: 'accurate' as const, liveGpu: true };
    expect(resolvePerformance('balanced', hw, c).liveModel).toBe('baseline');
    expect(resolvePerformance('accurate', hw, c).liveModel).toBe('accurate');
  });

  it('a slow or live-off result keeps live off for every preset', () => {
    for (const q of ['balanced', 'accurate'] as const) {
      expect(resolvePerformance(q, hw, { slow: true }).live).toBe(false);
      expect(resolvePerformance(q, hw, { live: false }).live).toBe(false);
    }
  });
});

describe('result file', () => {
  const tmp = () => mkdtemp(path.join(os.tmpdir(), 'scrb-check-'));
  const m: Measurements = {
    ...empty,
    final: [{ useGpu: true, threads: 4, rtf: 0.1 }],
  };

  it('round-trips a result for the same fingerprint', async () => {
    const file = path.join(await tmp(), 'sub', 'performance-check.json');
    const id = fingerprintOf(fp);
    await writeCheckResult(file, buildResult(id, m, new Date('2026-12-01T00:00:00Z')));
    const r = await readCheckResult(file, id);
    expect(r).toMatchObject({ version: CHECK_VERSION, checkedAt: '2026-12-01T00:00:00.000Z' });
    expect(r?.choice).toEqual({ finalThreads: 4, finalGpu: true });
  });

  it('ignores the file when hardware, driver, tools or models change', async () => {
    const file = path.join(await tmp(), 'c.json');
    await writeCheckResult(file, buildResult(fingerprintOf(fp), m));
    for (const change of [
      { cores: 8 },
      { gpuDriver: '2.0' },
      { toolVersions: 't2' },
      { modelVersions: 'm2' },
      { gpuName: 'other' },
    ])
      expect(await readCheckResult(file, fingerprintOf({ ...fp, ...change }))).toBeNull();
  });

  it('treats a missing, damaged or wrong-version file as no result', async () => {
    const dir = await tmp();
    const id = fingerprintOf(fp);
    expect(await readCheckResult(path.join(dir, 'none.json'), id)).toBeNull();
    const bad = path.join(dir, 'bad.json');
    await writeFile(bad, '{not json', 'utf8');
    expect(await readCheckResult(bad, id)).toBeNull();
    await writeFile(
      bad,
      JSON.stringify({ version: 99, fingerprint: id, checkedAt: '2026-12-01', choice: {} }),
    );
    expect(await readCheckResult(bad, id)).toBeNull();
  });

  it('drops invalid stored fields instead of trusting them', async () => {
    const file = path.join(await tmp(), 'c.json');
    const id = fingerprintOf(fp);
    await writeFile(
      file,
      JSON.stringify({
        version: CHECK_VERSION,
        fingerprint: id,
        checkedAt: '2026-12-01T00:00:00Z',
        choice: { finalThreads: 'many', liveThreads: 999, sherpaThreads: 3, liveModel: 'huge' },
      }),
    );
    expect((await readCheckResult(file, id))?.choice).toEqual({ sherpaThreads: 3 });
  });
});
