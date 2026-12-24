import { describe, expect, it } from 'vitest';
import { cpuSeconds, processTree, sealedFromManifests } from './long-run/app-run.mjs';

const manifest = (endNs, more = {}) => ({ endNs, endedBy: 'stop', chunks: [], gaps: [], ...more });

describe('app long run', () => {
  it('turns the app manifests into the shape the checker reads', () => {
    const gap = { kind: 'audioMissing', startNs: 1, endNs: 2 };
    const sealed = sealedFromManifests({
      microphone: manifest(10),
      meeting: manifest(12, { gaps: [gap] }),
    });
    expect(sealed).toMatchObject({
      outcome: 'ready',
      endNs: 12,
      gaps: [{ ...gap, track: 'meeting' }],
    });
    expect(Object.keys(sealed.tracks)).toEqual(['microphone', 'meeting']);
  });

  it('never calls a run ready when a track is missing or did not end with Stop', () => {
    expect(sealedFromManifests({ microphone: manifest(10) }).outcome).toBe('recovered');
    expect(
      sealedFromManifests({ microphone: manifest(10), meeting: manifest(9, { endedBy: 'crash' }) })
        .outcome,
    ).toBe('recovered');
  });

  it('counts only the test copy of Scribe and what it started', () => {
    const rows = [
      { pid: 1, ppid: 0, command: 'launchd' },
      { pid: 5, ppid: 1, command: 'Scribe' },
      { pid: 6, ppid: 1, command: 'Scribe --user-data-dir=/tmp/run/profile' },
      { pid: 8, ppid: 6, command: 'helper --type=gpu --user-data-dir=/tmp/run/profile' },
      { pid: 7, ppid: 6, command: 'scrb-capture' },
      { pid: 9, ppid: 7, command: 'child' },
      { pid: 10, ppid: 5, command: 'scrb-capture' },
    ];
    expect(
      processTree(rows, '/tmp/run/profile')
        .map((row) => row.pid)
        .sort(),
    ).toEqual([6, 7, 8, 9]);
    expect(processTree(rows, '/tmp/other')).toEqual([]);
  });

  it('reads ps cpu times, days included', () => {
    expect(cpuSeconds('1:02.50')).toBeCloseTo(62.5);
    expect(cpuSeconds('2:01:02')).toBe(7262);
    expect(cpuSeconds('1-00:00:01')).toBe(86401);
  });
});
