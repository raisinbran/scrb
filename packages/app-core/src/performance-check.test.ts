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

const empty: Measurements = {
  live: [],
  quietLive: [],
  final: [],
  sherpa: [],
  stage1TimedOut: false,
};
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

  it('turns live on at the limit and off just above it (the limit is inclusive; a result just above it takes the lower setting)', () => {
    const run = (rtf: number) =>
      decideChoice({ ...empty, live: [{ model: 'baseline', useGpu: false, threads: 4, rtf }] });
    expect(run(0.4).live).toBe(true);
    expect(run(0.41).live).toBe(false);
  });

  it('keeps baseline and accurate live settings separate', () => {
    const base = { model: 'baseline' as const, useGpu: false, threads: 4, rtf: 0.3 };
    expect(
      decideChoice({ ...empty, live: [base, { ...base, model: 'accurate', rtf: 0.5 }] }),
    ).toEqual({
      live: true,
      liveThreads: 4,
      liveGpu: false,
    });
    expect(
      decideChoice({
        ...empty,
        live: [base, { ...base, model: 'accurate', useGpu: true, threads: 8, rtf: 0.2 }],
      }),
    ).toEqual({ live: true, liveThreads: 4, liveGpu: false, accurate: { threads: 8, gpu: true } });
  });

  it('does not turn live off from an accurate-only failing run (baseline never measured)', () => {
    expect(
      decideChoice({
        ...empty,
        live: [{ model: 'accurate', useGpu: false, threads: 4, rtf: 0.9 }],
      }),
    ).toEqual({});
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

  it('picks the fewest final threads under the quiet limit, next to the fastest', () => {
    const run = (threads: number, rtf: number) => ({ useGpu: false, threads, rtf });
    const pick = (...final: ReturnType<typeof run>[]) => decideChoice({ ...empty, final });
    expect(pick(run(2, 0.38), run(4, 0.21), run(8, 0.15))).toMatchObject({
      finalThreads: 8,
      quietFinalThreads: 2,
    });
    expect(pick(run(2, 0.76), run(4, 0.3), run(8, 0.2)).quietFinalThreads).toBe(4);
    // Nothing is under the limit: the fastest keeps the wait bearable.
    expect(pick(run(2, 3), run(4, 2), run(8, 1.5)).quietFinalThreads).toBe(8);
  });

  it('keeps the quiet final threads on the same processor as the chosen one', () => {
    const c = decideChoice({
      ...empty,
      final: [
        { useGpu: false, threads: 2, rtf: 0.4 },
        { useGpu: true, threads: 4, rtf: 0.05 },
      ],
    });
    expect(c).toMatchObject({ finalGpu: true, finalThreads: 4, quietFinalThreads: 4 });
  });

  it('uses quiet live threads only under the quiet live limit', () => {
    const live = [{ model: 'baseline' as const, useGpu: false, threads: 4, rtf: 0.3 }];
    const pick = (rtf: number, useGpu = false) =>
      decideChoice({ ...empty, live, quietLive: [{ useGpu, threads: 2, rtf }] });
    expect(pick(0.09).quietLiveThreads).toBe(2);
    expect(pick(0.1).quietLiveThreads).toBeUndefined();
    expect(pick(0.05, true).quietLiveThreads).toBeUndefined();
    expect(pick(0.1)).toMatchObject({ live: true, liveThreads: 4 });
  });

  it('picks the pair that measured best on the 14700K: 2 final threads and 4 live threads', () => {
    const cpu = (threads: number, rtf: number) => ({ useGpu: false, threads, rtf });
    const c = decideChoice({
      ...empty,
      final: [cpu(2, 0.613), cpu(4, 0.323), cpu(8, 0.18)],
      live: [{ ...cpu(4, 0.2), model: 'baseline' }],
      quietLive: [cpu(2, 0.121)],
    });
    expect(resolvePerformance('balanced', hw, c)).toMatchObject({
      finalThreads: 2,
      liveThreads: 4,
      liveAudioContext: 768,
    });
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

  it('gives Balanced the quiet settings and Best quality the fastest ones', () => {
    const check = {
      finalThreads: 8,
      quietFinalThreads: 3,
      sherpaThreads: 8,
      liveThreads: 4,
      quietLiveThreads: 2,
    };
    expect(resolvePerformance('balanced', hw, check)).toMatchObject({
      finalThreads: 3,
      sherpaThreads: 3,
      liveThreads: 2,
      liveAudioContext: 768,
    });
    const full = resolvePerformance('accurate', hw, check);
    expect(full).toMatchObject({ finalThreads: 8, sherpaThreads: 8, liveThreads: 4 });
    expect(full.liveAudioContext).toBeUndefined();
  });

  it('keeps whole numbers in 2 to 8 at Best quality', () => {
    const p = resolvePerformance('accurate', hw, {
      finalThreads: 20,
      sherpaThreads: 1,
      liveThreads: 6,
    });
    expect(p.finalThreads).toBe(8);
    expect(p.sherpaThreads).toBe(2);
    expect(p.liveThreads).toBe(6);
  });

  it('Fast keeps live off, takes the quiet threads and ignores GPU and model choices', () => {
    const p = resolvePerformance('fast', hw, {
      finalThreads: 8,
      quietFinalThreads: 2,
      finalGpu: true,
      live: true,
      liveGpu: true,
      accurate: { threads: 8, gpu: true },
    });
    expect(p).toEqual({ live: false, liveThreads: 2, finalThreads: 2, sherpaThreads: 2 });
  });

  it('does not apply the accurate live model settings until the model swap exists', () => {
    const c = { live: true, liveThreads: 3, liveGpu: false, accurate: { threads: 7, gpu: true } };
    for (const q of ['balanced', 'accurate'] as const) {
      const p = resolvePerformance(q, hw, c);
      expect(p).toMatchObject({ liveThreads: 3, liveGpu: false });
      expect(p.liveModel).toBeUndefined();
    }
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
    expect(r?.choice).toEqual({ finalThreads: 4, quietFinalThreads: 4, finalGpu: true });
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

  it('discards the whole result when any stored field is invalid or the shape is wrong', async () => {
    const dir = await tmp();
    const id = fingerprintOf(fp);
    const at = '2026-12-01T00:00:00Z';
    const cases: unknown[] = [
      { choice: { finalThreads: 'many', sherpaThreads: 3 } },
      { choice: { liveThreads: 999 } },
      { choice: { accurate: { threads: 4 } } },
      { choice: null },
      { choice: [] },
      {},
      { checkedAt: 'not a date', choice: {} },
    ];
    for (const [n, extra] of cases.entries()) {
      const file = path.join(dir, `c${n}.json`);
      await writeFile(
        file,
        JSON.stringify({
          version: CHECK_VERSION,
          fingerprint: id,
          checkedAt: at,
          ...(extra as object),
        }),
      );
      expect(await readCheckResult(file, id)).toBeNull();
    }
    const nul = path.join(dir, 'null.json');
    await writeFile(nul, 'null');
    expect(await readCheckResult(nul, id)).toBeNull();
    await writeFile(nul, '[]');
    expect(await readCheckResult(nul, id)).toBeNull();
  });
});
