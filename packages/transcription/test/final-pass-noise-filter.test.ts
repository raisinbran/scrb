import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const transcribed: string[] = [];
vi.mock('../src/whisper.js', () => ({
  transcribeWholeFile: vi.fn(async (_t: unknown, wav: string) => {
    transcribed.push(wav);
    return [];
  }),
}));
vi.mock('../src/sherpa.js', () => ({
  SherpaWorker: {
    start: async () => ({
      diarizeFile: async () => [],
      embedSpans: async () => [],
      close: async () => undefined,
      kill: () => undefined,
    }),
  },
}));

const { runFinalPass } = await import('../src/finalPass.js');

function wav(n: number, amp: number): Buffer {
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0, 'latin1');
  b.writeUInt32LE(36 + n * 2, 4);
  b.write('WAVEfmt ', 8, 'latin1');
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16000, 24);
  b.writeUInt32LE(32000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36, 'latin1');
  b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / 7) * amp), 44 + i * 2);
  return b;
}
const hash = (p: string): string => createHash('sha256').update(readFileSync(p)).digest('hex');

describe('runFinalPass noise filter', () => {
  let dir: string;
  let mic: string;
  let meeting: string;
  beforeEach(() => {
    transcribed.length = 0;
    dir = mkdtempSync(join(tmpdir(), 'scrb-fp-nf-'));
    mic = join(dir, 'mic.wav');
    meeting = join(dir, 'meeting.wav');
    writeFileSync(mic, wav(32000, 8000));
    writeFileSync(meeting, wav(32000, 6000));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const base = () => ({
    tools: {} as never,
    models: { speechFinal: 'm', vad: 'v', segmentation: 's', embedding: 'e' } as never,
    tracks: [
      { kind: 'mic' as const, source: { wavPath: mic } },
      { kind: 'meeting' as const, source: { wavPath: meeting } },
    ],
    workDir: join(dir, 'work'),
  });

  it('is off by default: both tracks are transcribed as saved', async () => {
    await runFinalPass(base());
    expect(transcribed).toEqual([mic, meeting]);
  });

  it('falls back to the unfiltered mic when the helper fails, leaving originals alone and removing scratch', async () => {
    const before = [hash(mic), hash(meeting)];
    const results: { filtered: boolean; bypassReason?: string }[] = [];
    await runFinalPass({
      ...base(),
      noiseFilter: {
        helperPath: process.execPath,
        settings: { noiseSuppression: 'moderate', echoCancellation: true, autoGain: false },
        onResult: (r) => results.push(r),
      },
    });
    // process.execPath rejects the filter arguments, so the pass falls back to the unfiltered mic.
    expect(results).toEqual([{ filtered: false, bypassReason: 'helper-failed' }]);
    expect(transcribed).toEqual([mic, meeting]);
    expect([hash(mic), hash(meeting)]).toEqual(before);
    expect(existsSync(join(dir, 'work'))).toBe(false);
  });

  it('a persistently unremovable scratch output and directory do not fail the pass', async () => {
    const before = [hash(mic), hash(meeting)];
    const removed: string[] = [];
    const results: { filtered: boolean; bypassReason?: string }[] = [];
    const transcript = await runFinalPass({
      ...base(),
      removeScratch: async (p) => {
        removed.push(p);
        throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
      },
      noiseFilter: {
        helperPath: process.execPath,
        settings: { noiseSuppression: 'moderate', echoCancellation: true, autoGain: false },
        onResult: (r) => results.push(r),
      },
    });
    expect(transcript).toBeDefined();
    expect(results).toEqual([{ filtered: false, bypassReason: 'cleanup-failed' }]);
    expect(transcribed).toEqual([mic, meeting]);
    expect(removed).toContain(join(dir, 'work'));
    expect([hash(mic), hash(meeting)]).toEqual(before);
  });

  it('a scratch directory that cannot be removed after a normal pass keeps the transcript', async () => {
    const transcript = await runFinalPass({
      ...base(),
      removeScratch: async () => {
        throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
      },
    });
    expect(transcript).toBeDefined();
  });

  it('reports a scratch directory it could not remove by error code only', async () => {
    const codes: string[] = [];
    await runFinalPass({
      ...base(),
      removeScratch: async () => {
        throw Object.assign(new Error(`EBUSY ${dir}`), { code: 'EBUSY' });
      },
      onScratchLeft: (code) => codes.push(code),
    });
    expect(codes).toEqual(['EBUSY']);
  });

  it('bypasses without a helper and never touches the meeting track', async () => {
    const results: { filtered: boolean; bypassReason?: string }[] = [];
    await runFinalPass({
      ...base(),
      noiseFilter: {
        helperPath: undefined,
        settings: { noiseSuppression: 'high', echoCancellation: true, autoGain: false },
        onResult: (r) => results.push(r),
      },
    });
    expect(results).toEqual([{ filtered: false, bypassReason: 'helper-missing' }]);
    expect(transcribed).toEqual([mic, meeting]);
  });

  it('echo removal bypasses without a helper and leaves recognition on the saved tracks', async () => {
    const results: { applied: boolean; bypassReason?: string }[] = [];
    await runFinalPass({
      ...base(),
      echoRemoval: { helperPath: undefined, onResult: (r) => results.push(r) },
    });
    expect(results).toEqual([{ applied: false, bypassReason: 'helper-missing' }]);
    expect(transcribed).toEqual([mic, meeting]);
  });

  it('echo removal reports a missing meeting track as no reference', async () => {
    const results: { applied: boolean; bypassReason?: string }[] = [];
    await runFinalPass({
      ...base(),
      tracks: [{ kind: 'mic', source: { wavPath: mic } }],
      echoRemoval: { helperPath: process.execPath, onResult: (r) => results.push(r) },
    });
    expect(results).toEqual([{ applied: false, bypassReason: 'no-reference' }]);
  });

  it('echo removal falls back when the helper fails and never changes the originals', async () => {
    const before = [hash(mic), hash(meeting)];
    const results: { applied: boolean; bypassReason?: string }[] = [];
    await runFinalPass({
      ...base(),
      echoRemoval: { helperPath: process.execPath, onResult: (r) => results.push(r) },
    });
    expect(results).toEqual([{ applied: false, bypassReason: 'helper-failed' }]);
    expect(transcribed).toEqual([mic, meeting]);
    expect([hash(mic), hash(meeting)]).toEqual(before);
    expect(existsSync(join(dir, 'work'))).toBe(false);
  });

  it.skipIf(process.platform === 'win32')(
    'echo removal measures the helper output but still recognises the saved tracks',
    async () => {
      const helper = join(dir, 'fake-helper.sh');
      // Copies the mic file to --out, the way a canceller that changed nothing would.
      writeFileSync(
        helper,
        '#!/bin/sh\nwhile [ $# -gt 0 ]; do case "$1" in --mic) m="$2";; --out) o="$2";; esac; shift; done\ncp "$m" "$o"\n',
        { mode: 0o755 },
      );
      const before = [hash(mic), hash(meeting)];
      const results: { applied: boolean; bypassReason?: string }[] = [];
      await runFinalPass({
        ...base(),
        noiseFilter: {
          helperPath: undefined,
          settings: { noiseSuppression: 'off', echoCancellation: true, autoGain: false },
        },
        echoRemoval: { helperPath: helper, onResult: (r) => results.push(r) },
      });
      expect(results).toEqual([{ applied: true }]);
      expect(transcribed).toEqual([mic, meeting]);
      expect([hash(mic), hash(meeting)]).toEqual(before);
      expect(existsSync(join(dir, 'work'))).toBe(false);
    },
  );

  it.skipIf(process.platform === 'win32')(
    'without a meeting track, gain control still runs while echo removal reports no reference',
    async () => {
      const helper = join(dir, 'fake-helper.sh');
      writeFileSync(
        helper,
        '#!/bin/sh\nwhile [ $# -gt 0 ]; do case "$1" in --mic) m="$2";; --out) o="$2";; esac; shift; done\ncp "$m" "$o"\n',
        { mode: 0o755 },
      );
      const before = hash(mic);
      const gain: { filtered: boolean; bypassReason?: string }[] = [];
      const echo: { applied: boolean; bypassReason?: string }[] = [];
      await runFinalPass({
        ...base(),
        tracks: [{ kind: 'mic', source: { wavPath: mic } }],
        noiseFilter: {
          helperPath: helper,
          settings: { noiseSuppression: 'off', echoCancellation: false, autoGain: true },
          onResult: (r) => gain.push(r),
        },
        echoRemoval: { helperPath: helper, onResult: (r) => echo.push(r) },
      });
      expect(gain).toEqual([{ filtered: true }]);
      expect(echo).toEqual([{ applied: false, bypassReason: 'no-reference' }]);
      expect(transcribed).toEqual([join(realpathSync(dir), 'work', 'mic-filtered.wav')]);
      expect(hash(mic)).toBe(before);
    },
  );

  const exe =
    process.env['SCRB_APM_FILTER'] ??
    join(
      __dirname,
      '../../../native/apm-filter/build/scrb-apm-filter' +
        (process.platform === 'win32' ? '.exe' : ''),
    );
  it.skipIf(!existsSync(exe))(
    'with the real helper, recognition reads a scratch copy and the originals stay byte-identical',
    async () => {
      const before = [hash(mic), hash(meeting)];
      const results: { filtered: boolean }[] = [];
      await runFinalPass({
        ...base(),
        noiseFilter: {
          helperPath: exe,
          settings: { noiseSuppression: 'moderate', echoCancellation: true, autoGain: false },
          onResult: (r) => results.push(r),
        },
      });
      expect(results).toEqual([{ filtered: true }]);
      expect(transcribed[0]).not.toBe(mic);
      // The filter resolves links, and macOS's temporary folder is one.
      expect(transcribed[0]!.startsWith(join(realpathSync(dir), 'work'))).toBe(true);
      expect(transcribed[1]).toBe(meeting);
      expect([hash(mic), hash(meeting)]).toEqual(before);
      expect(existsSync(join(dir, 'work'))).toBe(false);
    },
  );
});
