import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { decodeChunk, toolsIn } from '@scrb/transcription';
import { chunk } from './chunk-fixture.ts';
import {
  lateStartNsFor,
  readPages,
  readSealedGaps,
  scanDigitalSilenceBatch,
  sealAudio,
  type TrackName,
} from './recovery.ts';

const dead = async () => false;
const SECOND = 1_000_000_000;
const decoderTools = toolsIn(join(import.meta.dirname, '../../transcription/.bin'));
const stopEvent = (atNs: number) => ({ event: 'stop', commandId: 'stop-1', atNs, seq: 4 });

function flipped(data: Buffer, at: number): Buffer {
  const copy = Buffer.from(data);
  copy[at] = (copy[at] ?? 0) ^ 0xff;
  return copy;
}

describe('sealAudio', () => {
  let audio: string;

  const put = (track: TrackName, name: string, data: Buffer) => {
    mkdirSync(join(audio, track), { recursive: true });
    writeFileSync(join(audio, track, name), data);
  };
  const logLine = (track: TrackName, lines: object[]) =>
    put(
      track,
      'chunks.log',
      Buffer.from(lines.map((line) => JSON.stringify(line)).join('\n') + '\n'),
    );
  const events = (lines: object[]) =>
    writeFileSync(
      join(audio, 'session.log'),
      lines.map((line) => JSON.stringify(line)).join('\n') + '\n',
    );

  const sealSilence = async (
    durationSeconds: number,
    samplesFor: (count: number) => Int16Array,
    track: TrackName = 'microphone',
  ) => {
    rmSync(join(audio, 'digital-silence.json'), { force: true });
    rmSync(join(audio, track), { recursive: true, force: true });
    const sampleRate = 16_000;
    let elapsed = 0;
    const sampleChunks = new Map<string, Int16Array>();
    const chunkLogs: object[] = [];
    let sequence = 0;
    while (elapsed < durationSeconds) {
      const seconds = Math.min(5, durationSeconds - elapsed);
      const file = `${sequence.toString().padStart(6, '0')}.opus`;
      put(track, file, chunk(sequence, elapsed * SECOND, seconds, sequence ? 'rollover' : 'start'));
      sampleChunks.set(file, samplesFor(seconds * sampleRate));
      chunkLogs.push({ file, closeReason: 'rollover' });
      elapsed += seconds;
      sequence += 1;
    }
    if (chunkLogs.length > 0)
      chunkLogs[chunkLogs.length - 1] = {
        file: `${(sequence - 1).toString().padStart(6, '0')}.opus`,
        closeReason: 'stop',
      };
    logLine(track, chunkLogs);
    const result = await sealAudio(audio, dead);
    const controller = new AbortController();
    let status = await scanDigitalSilenceBatch(
      audio,
      async (path) => sampleChunks.get(basename(path))!,
      controller.signal,
    );
    while (status === 'pending')
      status = await scanDigitalSilenceBatch(
        audio,
        async (path) => sampleChunks.get(basename(path))!,
        controller.signal,
      );
    return readSealedGaps(audio, result.endNs).filter((gap) => gap.track === track);
  };

  beforeEach(() => {
    audio = mkdtempSync(join(tmpdir(), 'scrb-recovery-'));
  });

  it('leaves a live worker alone', async () => {
    put('meeting', '000000.opus.part', chunk(0, 0, 3, 'start'));
    const result = await sealAudio(audio, async () => true);
    expect(result.outcome).toBe('writerAlive');
    expect(existsSync(join(audio, 'meeting', '000000.opus.part'))).toBe(true);
  });

  it.each([3, 12, 60])(
    'reports only %i seconds of digital silence when it meets the minimum',
    async (seconds) => {
      const gaps = await sealSilence(seconds, (count) => new Int16Array(count));
      expect(gaps).toHaveLength(seconds < 10 ? 0 : 1);
      if (seconds >= 10) expect(gaps[0]).toMatchObject({ startNs: 0, endNs: seconds * SECOND });
    },
  );

  it.each([3, 12, 60])('does not report %i seconds of quiet nonzero samples', async (seconds) => {
    const gaps = await sealSilence(seconds, (count) =>
      Int16Array.from({ length: count }, (_, i) => (i % 2 ? 32 : -32)),
    );
    expect(gaps).toEqual([]);
  });

  it('treats one LSB as silence, rejects two LSBs, and marks meeting silence as low confidence', async () => {
    const oneLsb = await sealSilence(10, (count) => new Int16Array(count).fill(1));
    expect(oneLsb).toHaveLength(1);
    const twoLsb = await sealSilence(10, (count) => new Int16Array(count).fill(2));
    expect(twoLsb).toEqual([]);

    events([{ event: 'open', wholeComputer: true, atNs: 0, seq: 1 }]);
    const meeting = await sealSilence(12, (count) => new Int16Array(count), 'meeting');
    expect(meeting).toEqual([
      { kind: 'possiblyMissing', track: 'meeting', startNs: 0, endNs: 12 * SECOND },
    ]);
  });

  it.each([3, 12, 60])(
    'applies the silence threshold to the meeting track at %i seconds',
    async (seconds) => {
      events([{ event: 'open', wholeComputer: true, atNs: 0, seq: 1 }]);
      const gaps = await sealSilence(seconds, (count) => new Int16Array(count), 'meeting');
      expect(gaps).toHaveLength(seconds < 10 ? 0 : 1);
      if (seconds >= 10) expect(gaps[0]).toMatchObject({ kind: 'possiblyMissing' });
    },
  );

  it('does not report meeting room tone above the sample threshold', async () => {
    events([{ event: 'open', wholeComputer: true, atNs: 0, seq: 1 }]);
    const gaps = await sealSilence(
      12,
      (count) => Int16Array.from({ length: count }, (_, i) => (i % 2 ? 32 : -32)),
      'meeting',
    );
    expect(gaps).toEqual([]);
  });

  it('finds a minimum-length zero run inside speech and includes runs at track edges', async () => {
    const sampleRate = 16_000;
    const file = '000000.opus';
    put('microphone', file, chunk(0, 0, 15, 'start'));
    const samples = new Int16Array(15 * sampleRate);
    samples.fill(200, 0, 2 * sampleRate);
    samples.fill(200, 14 * sampleRate);
    const result = await sealAudio(audio, dead);
    let status = await scanDigitalSilenceBatch(
      audio,
      async () => samples,
      new AbortController().signal,
    );
    while (status === 'pending')
      status = await scanDigitalSilenceBatch(
        audio,
        async () => samples,
        new AbortController().signal,
      );
    expect(readSealedGaps(audio, result.endNs)).toContainEqual({
      kind: 'audioMissing',
      track: 'microphone',
      startNs: 2 * SECOND,
      endNs: 14 * SECOND,
    });

    audio = mkdtempSync(join(tmpdir(), 'scrb-recovery-'));
    const edgeGaps = await sealSilence(10, (count) => new Int16Array(count));
    expect(edgeGaps).toContainEqual({
      kind: 'audioMissing',
      track: 'microphone',
      startNs: 0,
      endNs: 10 * SECOND,
    });
  });

  it('retains silence spans around an overlapping known fault gap', async () => {
    put('microphone', '000000.opus', chunk(0, 0, 12, 'start'));
    logLine('microphone', [{ file: '000000.opus', closeReason: 'stop' }]);
    const sealed = await sealAudio(audio, dead);
    const manifestPath = join(audio, 'microphone', 'chunks.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      gaps: { kind: string; track: string; startNs: number; endNs: number }[];
    };
    manifest.gaps.push({
      kind: 'audioMissing',
      track: 'microphone',
      startNs: 4 * SECOND,
      endNs: 6 * SECOND,
    });
    writeFileSync(manifestPath, JSON.stringify(manifest));

    const status = await scanDigitalSilenceBatch(
      audio,
      async () => new Int16Array(12 * 16_000),
      new AbortController().signal,
    );
    expect(status).toBe('complete');
    expect(readSealedGaps(audio, sealed.endNs)).toEqual([
      { kind: 'audioMissing', track: 'microphone', startNs: 0, endNs: 4 * SECOND },
      { kind: 'audioMissing', track: 'microphone', startNs: 4 * SECOND, endNs: 6 * SECOND },
      { kind: 'audioMissing', track: 'microphone', startNs: 6 * SECOND, endNs: 12 * SECOND },
    ]);
  });

  it.skipIf(!existsSync(decoderTools.ffmpeg))(
    'scans a generated saved Opus chunk through the real decoder',
    async () => {
      const sampleRate = 16_000;
      const samples = new Int16Array(12 * sampleRate);
      for (let i = 0; i < sampleRate / 2; i += 1) {
        samples[i] = Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 10_000;
      }
      for (let i = 11.5 * sampleRate; i < samples.length; i += 1) {
        samples[i] = Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 10_000;
      }

      const wav = Buffer.alloc(44 + samples.byteLength);
      wav.write('RIFF', 0);
      wav.writeUInt32LE(36 + samples.byteLength, 4);
      wav.write('WAVEfmt ', 8);
      wav.writeUInt32LE(16, 16);
      wav.writeUInt16LE(1, 20);
      wav.writeUInt16LE(1, 22);
      wav.writeUInt32LE(sampleRate, 24);
      wav.writeUInt32LE(sampleRate * 2, 28);
      wav.writeUInt16LE(2, 32);
      wav.writeUInt16LE(16, 34);
      wav.write('data', 36);
      wav.writeUInt32LE(samples.byteLength, 40);
      Buffer.from(samples.buffer).copy(wav, 44);
      const source = join(audio, 'invented.wav');
      const file = '000000.opus';
      const opus = join(audio, 'microphone', file);
      mkdirSync(join(audio, 'microphone'), { recursive: true });
      writeFileSync(source, wav);
      execFileSync(decoderTools.ffmpeg, [
        '-nostdin',
        '-v',
        'error',
        '-i',
        source,
        '-c:a',
        'libopus',
        '-application',
        'voip',
        '-b:a',
        '64k',
        '-vbr',
        'off',
        '-metadata',
        'START_NS=0',
        '-metadata',
        'RATE=16000',
        '-metadata',
        'SEQUENCE=0',
        '-metadata',
        'OPEN_REASON=start',
        '-y',
        opus,
      ]);
      logLine('microphone', [{ file, closeReason: 'stop' }]);

      const sealed = await sealAudio(audio, dead);
      const started = performance.now();
      const status = await scanDigitalSilenceBatch(
        audio,
        (path, signal) => decodeChunk(decoderTools, path, signal),
        new AbortController().signal,
      );
      const scanMs = performance.now() - started;
      expect(status).toBe('complete');
      expect(readSealedGaps(audio, sealed.endNs)).toContainEqual(
        expect.objectContaining({
          kind: 'audioMissing',
          track: 'microphone',
          startNs: expect.any(Number),
          endNs: expect.any(Number),
        }),
      );
      const note = readSealedGaps(audio, sealed.endNs).find((gap) => gap.track === 'microphone');
      expect(note && note.endNs - note.startNs).toBeGreaterThanOrEqual(10 * SECOND);
      expect(scanMs).toBeLessThan(5_000);
    },
  );

  it('counts decoded samples across rollover timestamp jitter and enforces the exact threshold', async () => {
    const addPair = (secondSamples: number) => {
      put('microphone', '000000.opus', chunk(0, 0, 5, 'start'));
      put('microphone', '000001.opus', chunk(1, 5 * SECOND + 30_000_000, 5, 'rollover'));
      logLine('microphone', [
        { file: '000000.opus', closeReason: 'rollover' },
        { file: '000001.opus', closeReason: 'stop' },
      ]);
      return async (path: string) =>
        basename(path) === '000000.opus'
          ? new Int16Array(4.99 * 16_000)
          : new Int16Array(secondSamples);
    };

    const below = addPair(4.99 * 16_000);
    const belowSealed = await sealAudio(audio, dead);
    let status = await scanDigitalSilenceBatch(audio, below, new AbortController().signal);
    while (status === 'pending')
      status = await scanDigitalSilenceBatch(audio, below, new AbortController().signal);
    expect(readSealedGaps(audio, belowSealed.endNs)).toEqual([]);

    audio = mkdtempSync(join(tmpdir(), 'scrb-recovery-'));
    const exact = addPair(5.01 * 16_000);
    const exactSealed = await sealAudio(audio, dead);
    status = await scanDigitalSilenceBatch(audio, exact, new AbortController().signal);
    while (status === 'pending')
      status = await scanDigitalSilenceBatch(audio, exact, new AbortController().signal);
    expect(readSealedGaps(audio, exactSealed.endNs)).toContainEqual(
      expect.objectContaining({ kind: 'audioMissing', startNs: 0 }),
    );
  });

  it('does not join silent samples across a confirmed pause', async () => {
    put('microphone', '000000.opus', chunk(0, 0, 5, 'start'));
    put('microphone', '000001.opus', chunk(1, 10 * SECOND, 5, 'rollover'));
    logLine('microphone', [
      { file: '000000.opus', closeReason: 'rollover' },
      { file: '000001.opus', closeReason: 'stop' },
    ]);
    events([
      { event: 'open', atNs: 0, seq: 1 },
      { event: 'pause', atNs: 5 * SECOND, seq: 2 },
      { event: 'resume', atNs: 10 * SECOND, seq: 3 },
      stopEvent(15 * SECOND),
    ]);
    const sealed = await sealAudio(audio, dead);
    let status = await scanDigitalSilenceBatch(
      audio,
      async () => new Int16Array(80_000),
      new AbortController().signal,
    );
    while (status === 'pending')
      status = await scanDigitalSilenceBatch(
        audio,
        async () => new Int16Array(80_000),
        new AbortController().signal,
      );
    expect(readSealedGaps(audio, sealed.endNs)).toEqual([
      { kind: 'paused', track: 'both', startNs: 5 * SECOND, endNs: 10 * SECOND },
    ]);
  });

  it('resumes after an interrupted chunk and leaves a timed-out chunk boundary unverified', async () => {
    put('microphone', '000000.opus', chunk(0, 0, 5, 'start'));
    put('microphone', '000001.opus', chunk(1, 5 * SECOND, 5, 'rollover'));
    put('microphone', '000002.opus', chunk(2, 10 * SECOND, 5, 'rollover'));
    logLine('microphone', [
      { file: '000000.opus', closeReason: 'rollover' },
      { file: '000001.opus', closeReason: 'rollover' },
      { file: '000002.opus', closeReason: 'stop' },
    ]);
    const sealed = await sealAudio(audio, dead);
    const abort = new AbortController();
    const interrupted = scanDigitalSilenceBatch(
      audio,
      async (_path, signal) => {
        if (_path.endsWith('000000.opus')) return new Int16Array(80_000);
        return new Promise<Int16Array>((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
          setTimeout(() => abort.abort(), 1);
        });
      },
      abort.signal,
    );
    expect(await interrupted).toBe('pending');

    const decoded: string[] = [];
    let status = await scanDigitalSilenceBatch(
      audio,
      async (path) => {
        decoded.push(basename(path));
        return new Int16Array(80_000);
      },
      new AbortController().signal,
    );
    while (status === 'pending')
      status = await scanDigitalSilenceBatch(
        audio,
        async (path) => {
          decoded.push(basename(path));
          return new Int16Array(80_000);
        },
        new AbortController().signal,
      );
    expect(decoded).toEqual(['000001.opus', '000002.opus']);
    expect(readSealedGaps(audio, sealed.endNs)).toContainEqual(
      expect.objectContaining({ startNs: 0, endNs: 15 * SECOND }),
    );
  });

  it('reports partial results as incomplete when a saved chunk cannot be decoded', async () => {
    put('microphone', '000000.opus', chunk(0, 0, 5, 'start'));
    put('microphone', '000001.opus', chunk(1, 5 * SECOND, 5, 'rollover'));
    await sealAudio(audio, dead);
    const status = await scanDigitalSilenceBatch(
      audio,
      async (path) => {
        if (path.endsWith('000000.opus')) throw new Error('unreadable fixture');
        return new Int16Array(80_000);
      },
      new AbortController().signal,
    );
    expect(status).toBe('incomplete');
    expect(readFileSync(join(audio, 'digital-silence.json'), 'utf8')).toContain('incomplete');
  });

  it('bounds each unresponsive saved-chunk decode and records the scan as incomplete', async () => {
    put('microphone', '000000.opus', chunk(0, 0, 5, 'start'));
    await sealAudio(audio, dead);
    let decoderAborted = false;
    const status = await scanDigitalSilenceBatch(
      audio,
      async (_path, signal) =>
        new Promise<Int16Array>((_resolve, reject) => {
          signal?.addEventListener(
            'abort',
            () => {
              decoderAborted = true;
              reject(new Error('decode canceled'));
            },
            { once: true },
          );
        }),
      new AbortController().signal,
    );
    expect(status).toBe('incomplete');
    expect(decoderAborted).toBe(true);
  });

  it('repairs a part cut mid-page, keeping the good pages', async () => {
    put('meeting', '000000.opus', chunk(0, 0, 5, 'start'));
    logLine('meeting', [{ file: '000000.opus', closeReason: 'rollover' }]);
    const part = chunk(1, 5 * SECOND, 3, 'rollover');
    put('meeting', '000001.opus.part', part.subarray(0, part.length - 40));

    const { outcome, tracks } = await sealAudio(audio, dead);

    expect(outcome).toBe('recovered');
    const chunks = tracks.meeting?.chunks ?? [];
    expect(chunks.map(({ state }) => state)).toEqual(['complete', 'recovered']);
    expect(chunks[1]?.endNs).toBe(7 * SECOND);
    const repaired = readFileSync(join(audio, 'meeting', '000001.opus'));
    const pages = readPages(repaired);
    expect(pages).toHaveLength(4);
    expect((pages.at(-1)?.flags ?? 0) & 4).toBe(4);
    expect(existsSync(join(audio, 'meeting', '000001.opus.part'))).toBe(false);
  });

  it('gives the same result when run twice', async () => {
    put('meeting', '000000.opus.part', chunk(0, 0, 3, 'start'));
    const first = await sealAudio(audio, dead);
    const second = await sealAudio(audio, dead);
    expect(second.tracks).toEqual(first.tracks);
    expect(second.endNs).toBe(first.endNs);
  });

  it('moves an unreadable file to damaged and keeps it', async () => {
    put('meeting', '000000.opus.part', Buffer.from('not audio'));
    put('meeting', '000001.opus', chunk(1, SECOND, 2, 'start'));
    const { tracks } = await sealAudio(audio, dead);
    expect(readdirSync(join(audio, 'meeting', 'damaged'))).toEqual(['000000.opus.part']);
    expect(tracks.meeting?.chunks.map(({ file }) => file)).toEqual(['000001.opus']);
  });

  it('marks a real 3 ms chunk discontinuity as missing audio', async () => {
    put('meeting', '000000.opus', chunk(0, 0, 2, 'start'));
    put('meeting', '000001.opus', chunk(1, 2 * SECOND + 3_000_000, 1, 'discontinuity'));
    const { gaps } = await sealAudio(audio, dead);
    expect(gaps).toEqual([
      {
        kind: 'audioMissing',
        track: 'meeting',
        startNs: 2 * SECOND,
        endNs: 2 * SECOND + 3_000_000,
      },
    ]);
  });

  it('keeps a short device-loss gap visible', async () => {
    put('meeting', '000000.opus', chunk(0, 0, 2, 'start'));
    put('meeting', '000001.opus', chunk(1, 2 * SECOND + 3_000_000, 1, 'device'));
    const { gaps } = await sealAudio(audio, dead);
    expect(gaps).toEqual([
      {
        kind: 'audioMissing',
        track: 'meeting',
        startNs: 2 * SECOND,
        endNs: 2 * SECOND + 3_000_000,
      },
    ]);
  });

  it('does not report 32 ms of ordinary chunk rollover jitter', async () => {
    put('meeting', '000000.opus', chunk(0, 0, 2, 'start'));
    put('meeting', '000001.opus', chunk(1, 2 * SECOND + 32_000_000, 2, 'rollover'));
    logLine('meeting', [{ file: '000000.opus', closeReason: 'rollover' }]);
    const { gaps } = await sealAudio(audio, dead);
    expect(gaps).toEqual([]);
  });

  it('still reports a rollover-sized gap when the chunk closed for another reason', async () => {
    put('meeting', '000000.opus', chunk(0, 0, 2, 'start'));
    put('meeting', '000001.opus', chunk(1, 2 * SECOND + 32_000_000, 2, 'rollover'));
    logLine('meeting', [{ file: '000000.opus', closeReason: 'permission' }]);
    const { gaps } = await sealAudio(audio, dead);
    expect(gaps).toEqual([
      {
        kind: 'audioMissing',
        track: 'meeting',
        startNs: 2 * SECOND,
        endNs: 2 * SECOND + 32_000_000,
      },
    ]);
  });

  it.each([50, 100, 200, 250])('still reports a %i ms gap between rollover chunks', async (ms) => {
    put('meeting', '000000.opus', chunk(0, 0, 2, 'start'));
    put('meeting', '000001.opus', chunk(1, 2 * SECOND + ms * 1_000_000, 2, 'rollover'));
    logLine('meeting', [{ file: '000000.opus', closeReason: 'rollover' }]);
    const { gaps } = await sealAudio(audio, dead);
    expect(gaps).toHaveLength(1);
  });

  it('still reports a 25 s microphone gap closed by permission', async () => {
    put('microphone', '000000.opus', chunk(0, 0, 2, 'start'));
    put('microphone', '000001.opus', chunk(1, 27 * SECOND, 2, 'permission'));
    logLine('microphone', [{ file: '000000.opus', closeReason: 'permission' }]);
    const { gaps } = await sealAudio(audio, dead);
    expect(gaps).toEqual([
      { kind: 'audioMissing', track: 'microphone', startNs: 2 * SECOND, endNs: 27 * SECOND },
    ]);
  });

  it('T13: preserves two confirmed pauses as separate spans', async () => {
    put('meeting', '000000.opus', chunk(0, 0, 1, 'start'));
    put('meeting', '000001.opus', chunk(1, 3 * SECOND, 1, 'resume'));
    put('meeting', '000002.opus', chunk(2, 6 * SECOND, 1, 'resume'));
    events([
      { event: 'pause', atNs: SECOND, seq: 1 },
      { event: 'resume', atNs: 3 * SECOND, seq: 2 },
      { event: 'pause', atNs: 4 * SECOND, seq: 3 },
      { event: 'resume', atNs: 6 * SECOND, seq: 4 },
    ]);
    const { gaps } = await sealAudio(audio, dead);
    expect(gaps).toEqual([
      { kind: 'paused', track: 'both', startNs: SECOND, endNs: 3 * SECOND },
      { kind: 'paused', track: 'both', startNs: 4 * SECOND, endNs: 6 * SECOND },
    ]);
  });

  it('T14: retains original chunk sequence and every Ogg page on a clean seal', async () => {
    for (const index of [0, 1, 2]) {
      put(
        'meeting',
        `${String(index).padStart(6, '0')}.opus`,
        chunk(index, index * 2 * SECOND, 2, index === 0 ? 'start' : 'rollover'),
      );
    }
    logLine(
      'meeting',
      [0, 1, 2].map((index) => ({
        file: `${String(index).padStart(6, '0')}.opus`,
        closeReason: 'stop',
      })),
    );
    const result = await sealAudio(audio, dead);
    const sealed = result.tracks.meeting?.chunks ?? [];
    expect(sealed.map((part) => part.seq)).toEqual([0, 1, 2]);
    expect(sealed.map((part) => part.state)).toEqual(['complete', 'complete', 'complete']);
    expect(result.gaps).toEqual([]);
    for (const part of sealed) {
      expect(readPages(readFileSync(join(audio, 'meeting', part.file)))).toHaveLength(4);
    }
  });

  it('marks a timestamp hole as missing audio, never paused', async () => {
    put('meeting', '000000.opus', chunk(0, 0, 2, 'start'));
    put('meeting', '000001.opus', chunk(1, 5 * SECOND, 2, 'discontinuity'));
    const { gaps, tracks } = await sealAudio(audio, dead);
    expect(gaps).toEqual([
      { kind: 'audioMissing', track: 'meeting', startNs: 2 * SECOND, endNs: 5 * SECOND },
    ]);
    expect(tracks.meeting?.gaps).toEqual([
      { kind: 'audioMissing', track: 'meeting', startNs: 2 * SECOND, endNs: 5 * SECOND },
    ]);
  });

  it('shows a confirmed pause as paused and nothing as missing', async () => {
    put('meeting', '000000.opus', chunk(0, 0, 2, 'start'));
    put('meeting', '000001.opus', chunk(1, 5 * SECOND, 2, 'resume'));
    events([
      { event: 'pause', atNs: 2 * SECOND, seq: 1 },
      { event: 'resume', atNs: 5 * SECOND, seq: 2 },
    ]);
    const { gaps } = await sealAudio(audio, dead);
    expect(gaps).toEqual([
      { kind: 'paused', track: 'both', startNs: 2 * SECOND, endNs: 5 * SECOND },
    ]);
  });

  it('confirms a pause after a long stretch on the device clock that has drifted from the host clock', async () => {
    // 5.6 hours of rollover chunks: the device-derived end is 0.15 s behind the host time of the pause (about 7.5 ppm).
    put('meeting', '000000.opus', chunk(0, 0, 20_000, 'start'));
    put('meeting', '000001.opus', chunk(1, 20_003 * SECOND, 2, 'resume'));
    events([
      { event: 'pause', atNs: 20_000.15 * SECOND, seq: 1 },
      { event: 'resume', atNs: 20_003 * SECOND, seq: 2 },
    ]);
    const { gaps } = await sealAudio(audio, dead);
    expect(gaps).toEqual([
      { kind: 'paused', track: 'both', startNs: 20_000.15 * SECOND, endNs: 20_003 * SECOND },
    ]);
  });

  it('counts the stretch back through rollover chunks to the last host-anchored open', async () => {
    put('meeting', '000000.opus', chunk(0, 0, 10_000, 'start'));
    put('meeting', '000001.opus', chunk(1, 10_000 * SECOND, 10_000, 'rollover'));
    put('meeting', '000002.opus', chunk(2, 20_003 * SECOND, 2, 'resume'));
    events([
      { event: 'pause', atNs: 20_000.9 * SECOND, seq: 1 },
      { event: 'resume', atNs: 20_003 * SECOND, seq: 2 },
    ]);
    const { gaps } = await sealAudio(audio, dead);
    expect(gaps.map((gap) => gap.kind)).toEqual(['paused']);
  });

  it('restarts the stretch at a chunk that opened on the host clock', async () => {
    // Same 0.9 s offset, but the stretch began at 10 000 s, so only about 0.6 s of drift is allowed.
    put('meeting', '000000.opus', chunk(0, 0, 10_000, 'start'));
    put('meeting', '000001.opus', chunk(1, 10_000 * SECOND, 10_000, 'resume'));
    put('meeting', '000002.opus', chunk(2, 20_003 * SECOND, 2, 'resume'));
    events([
      { event: 'pause', atNs: 20_000.9 * SECOND, seq: 1 },
      { event: 'resume', atNs: 20_003 * SECOND, seq: 2 },
    ]);
    const { gaps } = await sealAudio(audio, dead);
    expect(gaps.some((gap) => gap.kind === 'audioMissing')).toBe(true);
  });

  it('still reports a gap that starts well before a pause after a long stretch', async () => {
    put('meeting', '000000.opus', chunk(0, 0, 20_000, 'start'));
    put('meeting', '000001.opus', chunk(1, 20_003 * SECOND, 2, 'resume'));
    events([
      { event: 'pause', atNs: 20_002 * SECOND, seq: 1 },
      { event: 'resume', atNs: 20_003 * SECOND, seq: 2 },
    ]);
    const { gaps } = await sealAudio(audio, dead);
    expect(gaps.some((gap) => gap.kind === 'audioMissing')).toBe(true);
  });

  it('ends a meeting that crashed while paused at the pause', async () => {
    put('meeting', '000000.opus', chunk(0, 0, 2, 'start'));
    events([{ event: 'pause', atNs: 2 * SECOND, seq: 1 }]);
    const { gaps, endNs, outcome } = await sealAudio(audio, dead);
    expect(outcome).toBe('recovered');
    expect(endNs).toBe(2 * SECOND);
    expect(gaps).toEqual([
      { kind: 'paused', track: 'both', startNs: 2 * SECOND, endNs: 2 * SECOND },
    ]);
  });

  it('keeps a clean Stop after Pause', async () => {
    for (const track of ['meeting', 'microphone'] as const) {
      put(track, '000000.opus', chunk(0, 0, 2, 'start'));
      logLine(track, [{ file: '000000.opus', closeReason: 'pause' }]);
    }
    events([{ event: 'pause', atNs: 2 * SECOND, seq: 3 }, stopEvent(5 * SECOND)]);
    const before = ['meeting', 'microphone'].map((track) =>
      readFileSync(join(audio, track, '000000.opus')),
    );

    const first = await sealAudio(audio, dead);
    const again = await sealAudio(audio, dead);

    expect(first.outcome).toBe('ready');
    expect(first.endNs).toBe(5 * SECOND);
    expect(first.tracks.microphone?.endedBy).toBe('stop');
    expect(first.tracks.meeting?.endedBy).toBe('stop');
    expect(first.gaps).toEqual([
      { kind: 'paused', track: 'both', startNs: 2 * SECOND, endNs: 5 * SECOND },
    ]);
    expect(again).toEqual(first);
    for (const [index, track] of ['meeting', 'microphone'].entries()) {
      expect(readFileSync(join(audio, track, '000000.opus'))).toEqual(before[index]);
    }
  });

  it('stops immediately after Resume', async () => {
    put('microphone', '000000.opus', chunk(0, 0, 2, 'start'));
    put('meeting', '000000.opus', chunk(0, 0, 2, 'start'));
    logLine('microphone', [{ file: '000000.opus', closeReason: 'stop' }]);
    logLine('meeting', [{ file: '000000.opus', closeReason: 'pause' }]);
    events([
      { event: 'pause', atNs: 2 * SECOND, seq: 2 },
      { event: 'resume', atNs: 3 * SECOND, seq: 3 },
      stopEvent(3 * SECOND + 10_000_000),
    ]);

    const result = await sealAudio(audio, dead);
    expect(result.outcome).toBe('ready');
    expect(result.endNs).toBe(3 * SECOND + 10_000_000);
    expect(result.gaps).toEqual([
      { kind: 'paused', track: 'both', startNs: 2 * SECOND, endNs: 3 * SECOND },
    ]);
  });

  it('preserves permission loss through Stop', async () => {
    put('microphone', '000000.opus', chunk(0, 0, 3, 'start'));
    put('meeting', '000000.opus', chunk(0, 0, 1, 'start'));
    logLine('microphone', [{ file: '000000.opus', closeReason: 'stop' }]);
    logLine('meeting', [{ file: '000000.opus', closeReason: 'permission' }]);
    events([{ event: 'open', wholeComputer: true, seq: 1 }, stopEvent(3 * SECOND)]);

    const result = await sealAudio(audio, dead);
    expect(result.outcome).toBe('ready');
    expect(result.gaps).toEqual([
      { kind: 'audioMissing', track: 'meeting', startNs: SECOND, endNs: 3 * SECOND },
    ]);
  });

  describe('a meeting app that closed', () => {
    const CLOSED = { event: 'meetingAppClosed' };
    const missing = (startNs: number, endNs: number) => ({
      kind: 'audioMissing',
      track: 'meeting',
      startNs,
      endNs,
    });
    const paused = (startNs: number, endNs: number) => ({
      kind: 'paused',
      track: 'both',
      startNs,
      endNs,
    });
    /** The app closed at 1 s; the microphone went on to `micSeconds`. */
    const seal = async (micSeconds: number, log: object[], closeReason = 'sourceChanged') => {
      put('microphone', '000000.opus', chunk(0, 0, micSeconds, 'start'));
      put('meeting', '000000.opus', chunk(0, 0, 1, 'start'));
      logLine('microphone', [{ file: '000000.opus', closeReason: 'stop' }]);
      logLine('meeting', [{ file: '000000.opus', closeReason }]);
      events(log);
      const result = await sealAudio(audio, dead);
      expect(result.outcome).toBe('ready');
      expect(await sealAudio(audio, dead)).toEqual(result);
      return result.gaps;
    };

    it.each([
      ['one app', {}],
      ['Teams, recorded from its output device', { followApp: 'ms-teams.exe' }],
    ])('marks the time to Stop as missing for %s', async (_, open) => {
      const log = [{ event: 'open', wholeComputer: false, ...open }, CLOSED, stopEvent(4 * SECOND)];
      expect(await seal(4, log)).toEqual([missing(SECOND, 4 * SECOND)]);
    });

    it('marks only the time before a pause as missing', async () => {
      const log = [CLOSED, { event: 'pause', atNs: 4 * SECOND }, stopEvent(9 * SECOND)];
      expect(await seal(4, log)).toEqual([
        missing(SECOND, 4 * SECOND),
        paused(4 * SECOND, 9 * SECOND),
      ]);
    });

    it('marks the time after Resume when the app closed during the pause', async () => {
      const log = [
        { event: 'pause', atNs: SECOND },
        CLOSED,
        { event: 'resume', atNs: 3 * SECOND },
        stopEvent(6 * SECOND),
      ];
      expect(await seal(6, log, 'pause')).toEqual([
        paused(SECOND, 3 * SECOND),
        missing(3 * SECOND, 6 * SECOND),
      ]);
    });

    it('marks nothing at the end once another app was opened, or when no app closed', async () => {
      const reopened = [CLOSED, { event: 'meetingOpened' }, stopEvent(4 * SECOND)];
      expect(await seal(4, reopened)).toEqual([]);
      rmSync(audio, { recursive: true });
      expect(await seal(4, [stopEvent(4 * SECOND)])).toEqual([]);
    });
  });

  it('rejects invalid terminal Stop records', async () => {
    const valid = JSON.stringify(stopEvent(2 * SECOND)) + '\n';
    const invalid = [
      valid.slice(0, -1),
      valid + '{invalid}\n',
      valid + JSON.stringify({ event: 'resume', atNs: 2 * SECOND, seq: 5 }) + '\n',
      JSON.stringify({ ...stopEvent(2 * SECOND), commandId: '' }) + '\n',
      JSON.stringify({ ...stopEvent(2 * SECOND), seq: 0 }) + '\n',
      JSON.stringify(stopEvent(Number.MAX_SAFE_INTEGER + 1)) + '\n',
    ];
    for (const text of invalid) {
      const folder = mkdtempSync(join(tmpdir(), 'scrb-invalid-stop-'));
      try {
        mkdirSync(join(folder, 'microphone'));
        writeFileSync(join(folder, 'microphone', '000000.opus'), chunk(0, 0, 2, 'start'));
        writeFileSync(join(folder, 'session.log'), text);
        const result = await sealAudio(folder, dead);
        expect(result.outcome).toBe('recovered');
        expect(result.tracks.microphone?.endedBy).toBe('crash');
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    }
  });

  it('keeps an earlier crash seal unchanged', async () => {
    put('microphone', '000000.opus', chunk(0, 0, 2, 'start'));
    const first = await sealAudio(audio, dead);
    events([stopEvent(3 * SECOND)]);

    const again = await sealAudio(audio, dead);

    expect(first.outcome).toBe('recovered');
    expect(again.outcome).toBe('recovered');
    expect(again.tracks.microphone?.endedBy).toBe('crash');
  });

  it('marks the shorter track missing up to the end of the longer one', async () => {
    put('meeting', '000000.opus', chunk(0, 0, 4, 'start'));
    put('microphone', '000000.opus', chunk(0, 0, 2, 'start'));
    const { gaps } = await sealAudio(audio, dead);
    expect(gaps).toEqual([
      { kind: 'audioMissing', track: 'microphone', startNs: 2 * SECOND, endNs: 4 * SECOND },
    ]);
  });

  it('survives a cut or damage at every byte of the last page', async () => {
    const whole = chunk(0, 0, 2, 'start');
    const lastPage = readPages(whole).at(-1);
    for (let at = lastPage?.start ?? 0; at < whole.length; at += 7) {
      for (const damaged of [whole.subarray(0, at), flipped(whole, at)]) {
        rmSync(join(audio, 'meeting'), { recursive: true, force: true });
        put('meeting', '000000.opus.part', damaged);
        const { tracks } = await sealAudio(audio, dead);
        expect(tracks.meeting?.endNs).toBe(SECOND);
        expect(readPages(readFileSync(join(audio, 'meeting', '000000.opus')))).toHaveLength(3);
        rmSync(join(audio, 'meeting', 'chunks.json'), { force: true });
      }
    }
    // Each round syncs files to disk, which took over 5 s in all on the Windows CI machine.
  }, 60_000);

  it('trusts the finished chunk when a crash left it and its part', async () => {
    put('meeting', '000000.opus', chunk(0, 0, 3, 'start'));
    put('meeting', '000000.opus.part', chunk(0, 0, 1, 'start'));
    const { tracks } = await sealAudio(audio, dead);
    expect(tracks.meeting?.endNs).toBe(3 * SECOND);
    expect(existsSync(join(audio, 'meeting', '000000.opus.part'))).toBe(false);
  });

  it('clears a half-written repair and repairs again', async () => {
    put('meeting', '000000.opus.part', chunk(0, 0, 2, 'start'));
    put('meeting', '000000.opus.tmp', Buffer.from('half a file'));
    const { tracks } = await sealAudio(audio, dead);
    expect(tracks.meeting?.endNs).toBe(2 * SECOND);
    expect(existsSync(join(audio, 'meeting', '000000.opus.tmp'))).toBe(false);
  });

  it('keeps a meeting that crashed before any audio was saved', async () => {
    mkdirSync(join(audio, 'meeting'));
    mkdirSync(join(audio, 'microphone'));
    const { outcome, endNs } = await sealAudio(audio, dead);
    expect(outcome).toBe('recovered');
    expect(endNs).toBe(0);
  });

  it('rebuilds a damaged chunks.json from the chunks', async () => {
    put('meeting', '000000.opus', chunk(0, 0, 2, 'start'));
    put('meeting', 'chunks.json', Buffer.from('{ not json'));
    const { tracks } = await sealAudio(audio, dead);
    expect(tracks.meeting?.endNs).toBe(2 * SECOND);
  });

  it('refuses a chunks.json from a newer version', async () => {
    put('meeting', '000000.opus', chunk(0, 0, 2, 'start'));
    put('meeting', 'chunks.json', Buffer.from(JSON.stringify({ schemaVersion: 99 })));
    await expect(sealAudio(audio, dead)).rejects.toThrow('newer');
  });

  it('keeps the good pages of a damaged chunk in mid-sequence, and marks the hole', async () => {
    put('meeting', '000000.opus', chunk(0, 0, 5, 'start'));
    const middle = chunk(1, 5 * SECOND, 5, 'rollover');
    put('meeting', '000001.opus', flipped(middle, readPages(middle)[4]?.start ?? 0));
    put('meeting', '000002.opus', chunk(2, 10 * SECOND, 5, 'rollover'));
    const { tracks, gaps } = await sealAudio(audio, dead);
    expect(tracks.meeting?.chunks).toHaveLength(3);
    expect(tracks.meeting?.chunks[1]?.endNs).toBe(7 * SECOND);
    expect(gaps).toEqual([
      { kind: 'audioMissing', track: 'meeting', startNs: 7 * SECOND, endNs: 10 * SECOND },
    ]);
  });

  it('calls a clean stop ready when one track has no audio, and marks that track missing', async () => {
    put('microphone', '000000.opus', chunk(0, 0, 2, 'start'));
    logLine('microphone', [{ file: '000000.opus', closeReason: 'stop' }]);
    events([stopEvent(2 * SECOND)]);
    mkdirSync(join(audio, 'meeting'));
    const { outcome, gaps } = await sealAudio(audio, dead);
    expect(outcome).toBe('ready');
    expect(gaps).toEqual([
      { kind: 'audioMissing', track: 'meeting', startNs: 0, endNs: 2 * SECOND },
    ]);
  });

  describe('a silent whole-computer meeting track', () => {
    const open = { event: 'open', wholeComputer: true, atNs: 0, seq: 1 };
    const opened = { event: 'meetingOpened', atNs: 0, seq: 2 };
    const possibly = [{ kind: 'possiblyMissing', track: 'meeting', startNs: 0, endNs: 2 * SECOND }];
    const run = async (log: object[]) => {
      put('microphone', '000000.opus', chunk(0, 0, 2, 'start'));
      mkdirSync(join(audio, 'meeting'));
      events(log);
      return sealAudio(audio, dead);
    };

    it('keeps a short silence in saved data for timeline filtering', async () => {
      const { outcome, gaps, tracks } = await run([open, opened, stopEvent(2 * SECOND)]);
      expect(outcome).toBe('ready');
      expect(gaps).toEqual(possibly);
      expect(tracks.meeting?.gaps).toEqual(possibly);
      expect(readSealedGaps(audio, 2 * SECOND)).toEqual(possibly);
    });

    it('keeps short unconfirmed silence in saved data for timeline filtering', async () => {
      const result = await run([open, stopEvent(2 * SECOND)]);
      expect(result.gaps).toEqual(possibly);
      expect(result.tracks.meeting?.gaps).toEqual(possibly);
      expect(readSealedGaps(audio, 2 * SECOND)).toEqual(possibly);
    });

    it('keeps a known source-open failure visible', async () => {
      const failed = { event: 'meetingFailed', atNs: 0, seq: 2 };
      expect((await run([open, failed, stopEvent(2 * SECOND)])).gaps).toEqual([
        { ...possibly[0], kind: 'audioMissing' },
      ]);
    });

    it('keeps a known source failure after opening visible', async () => {
      const died = { event: 'meetingFailed', atNs: SECOND, seq: 3 };
      expect((await run([open, opened, died, stopEvent(2 * SECOND)])).gaps).toEqual([
        { ...possibly[0], kind: 'audioMissing' },
      ]);
    });

    it('keeps later loopback silence low confidence after a source recovers', async () => {
      put('meeting', '000000.opus', chunk(0, 0, 15, 'start'));
      events([
        open,
        { event: 'meetingFailed', atNs: 2 * SECOND, seq: 2 },
        { event: 'meetingOpened', atNs: 4 * SECOND, seq: 3 },
        stopEvent(15 * SECOND),
      ]);
      const sealed = await sealAudio(audio, dead);
      const samples = new Int16Array(15 * 16_000);
      samples.fill(200, 0, 4 * 16_000);
      let status = await scanDigitalSilenceBatch(
        audio,
        async () => samples,
        new AbortController().signal,
      );
      while (status === 'pending')
        status = await scanDigitalSilenceBatch(
          audio,
          async () => samples,
          new AbortController().signal,
        );
      expect(readSealedGaps(audio, sealed.endNs)).toContainEqual({
        kind: 'possiblyMissing',
        track: 'meeting',
        startNs: 4 * SECOND,
        endNs: 15 * SECOND,
      });
    });

    it('keeps short crash silence in saved data for timeline filtering', async () => {
      const result = await run([open, opened]);
      expect(result.gaps).toEqual(possibly);
      expect(result.tracks.meeting?.gaps).toEqual(possibly);
    });

    it('still warns after a worker restart', async () => {
      const restart = { event: 'restart', atNs: 1 * SECOND, seq: 3 };
      const { gaps } = await run([open, opened, restart, stopEvent(2 * SECOND)]);
      expect(gaps.filter((gap) => gap.track === 'meeting')).not.toEqual([]);
    });
  });

  it.each(['device', 'serviceRestarted'])(
    'calls whole-computer audio lost when the stream failed: %s',
    async (reason) => {
      put('meeting', '000000.opus', chunk(0, 0, 2, 'start'));
      put('meeting', '000001.opus', chunk(1, 5 * SECOND, 2, reason));
      events([{ event: 'open', wholeComputer: true, seq: 1 }]);
      const { gaps } = await sealAudio(audio, dead);
      expect(gaps).toEqual([
        { kind: 'audioMissing', track: 'meeting', startNs: 2 * SECOND, endNs: 5 * SECOND },
      ]);
    },
  );

  it.each(['discontinuity', 'streamDead'])(
    'keeps whole-computer audio possibly lost after a %s, which silence can cause',
    async (reason) => {
      put('meeting', '000000.opus', chunk(0, 0, 2, 'start'));
      put('meeting', '000001.opus', chunk(1, 5 * SECOND, 2, reason));
      events([{ event: 'open', wholeComputer: true, seq: 1 }]);
      const { gaps } = await sealAudio(audio, dead);
      expect(gaps).toEqual([
        { kind: 'possiblyMissing', track: 'meeting', startNs: 2 * SECOND, endNs: 5 * SECOND },
      ]);
    },
  );

  describe('a late first chunk', () => {
    const late = (start: number) => ({
      kind: 'audioMissing',
      track: 'microphone',
      startNs: 0,
      endNs: start,
    });

    it('still leaves a first chunk at 1.99 s unmarked on the Mac', async () => {
      put('microphone', '000000.opus', chunk(0, 1.99 * SECOND, 2, 'start'));
      events([{ event: 'open', seq: 1 }]);
      const { gaps } = await sealAudio(audio, dead, MAC);
      expect(gaps).toEqual([]);
    });

    it('keeps the 100 ms limit on Windows: a first chunk at 1.5 s is reported', async () => {
      put('microphone', '000000.opus', chunk(0, 1.5 * SECOND, 2, 'start'));
      events([{ event: 'open', seq: 1 }]);
      const { gaps } = await sealAudio(audio, dead, lateStartNsFor('win32'));
      expect(gaps).toEqual([late(1.5 * SECOND)]);
    });

    it('marks a first chunk past 2 s, the line between start-up and failure', async () => {
      put('microphone', '000000.opus', chunk(0, 2 * SECOND, 2, 'start'));
      events([{ event: 'open', seq: 1 }]);
      const { gaps } = await sealAudio(audio, dead, MAC);
      expect(gaps).toEqual([late(2 * SECOND)]);
    });

    it('is marked with no restart', async () => {
      put('microphone', '000000.opus', chunk(0, 4.6 * SECOND, 2, 'device'));
      events([{ event: 'open', seq: 1 }]);
      const { gaps } = await sealAudio(audio, dead);
      expect(gaps).toEqual([late(4.6 * SECOND)]);
    });

    const MAC = lateStartNsFor('darwin');

    it('leaves a normal start unmarked, including 1 s of capture start-up', async () => {
      put('microphone', '000000.opus', chunk(0, 1 * SECOND, 2, 'start'));
      events([{ event: 'open', seq: 1 }]);
      const { gaps } = await sealAudio(audio, dead, MAC);
      expect(gaps).toEqual([]);
    });

    it('is one span when a restart also came before it', async () => {
      put('microphone', '000000.opus', chunk(0, 3 * SECOND, 2, 'workerRestarted'));
      events([
        { event: 'open', seq: 1 },
        { event: 'restart', atNs: 3 * SECOND, seq: 2 },
      ]);
      const { gaps } = await sealAudio(audio, dead);
      expect(gaps).toEqual([late(3 * SECOND)]);
    });

    it('does not call a pause at Start missing audio', async () => {
      put('microphone', '000000.opus', chunk(0, 30.01 * SECOND, 2, 'resume'));
      events([
        { event: 'open', seq: 1 },
        { event: 'pause', atNs: 0.01 * SECOND, seq: 2 },
        { event: 'resume', atNs: 30 * SECOND, seq: 3 },
      ]);
      const { gaps } = await sealAudio(audio, dead);
      expect(gaps).toEqual([
        { kind: 'paused', track: 'both', startNs: 0.01 * SECOND, endNs: 30 * SECOND },
      ]);
    });

    it('is only possibly missing when a followed device played nothing yet', async () => {
      put('meeting', '000000.opus', chunk(0, 8 * SECOND, 2, 'start'));
      events([{ event: 'open', wholeComputer: false, followApp: 'ms-teams.exe', seq: 1 }]);
      const { gaps } = await sealAudio(audio, dead);
      expect(gaps).toEqual([
        { kind: 'possiblyMissing', track: 'meeting', startNs: 0, endNs: 8 * SECOND },
      ]);
    });
  });

  describe('after a worker restart', () => {
    const OPENED = { event: 'open', seq: 1 };
    const restart = (at: number) => ({ event: 'restart', atNs: at * SECOND, seq: 2 });
    const missing = (track: TrackName, start: number, end: number) => ({
      kind: 'audioMissing',
      track,
      startNs: start * SECOND,
      endNs: end * SECOND,
    });

    it('marks the down time on both tracks', async () => {
      for (const track of ['microphone', 'meeting'] as const) {
        put(track, '000000.opus', chunk(0, 0, 2, 'start'));
        put(track, '000001.opus', chunk(1, 5 * SECOND, 2, 'workerRestarted'));
      }
      events([OPENED, OPENED, restart(4)]);
      const { gaps, endNs } = await sealAudio(audio, dead);
      expect(gaps).toEqual(expect.arrayContaining([missing('microphone', 2, 5)]));
      expect(gaps).toEqual(expect.arrayContaining([missing('meeting', 2, 5)]));
      expect(gaps).toHaveLength(2);
      expect(endNs).toBe(7 * SECOND);
    });

    it('keeps pauses apart when each worker numbers its log from 1', async () => {
      put('microphone', '000000.opus', chunk(0, 0, 2, 'start'));
      put('microphone', '000001.opus', chunk(1, 3 * SECOND, 1, 'resume'));
      put('microphone', '000002.opus', chunk(2, 6 * SECOND, 1, 'workerRestarted'));
      put('microphone', '000003.opus', chunk(3, 9 * SECOND, 1, 'resume'));
      events([
        OPENED,
        { event: 'pause', atNs: 2 * SECOND, seq: 2 },
        { event: 'resume', atNs: 3 * SECOND, seq: 3 },
        OPENED,
        restart(6),
        { event: 'pause', atNs: 7 * SECOND, seq: 3 },
        { event: 'resume', atNs: 9 * SECOND, seq: 4 },
      ]);
      const { gaps } = await sealAudio(audio, dead);
      expect(gaps).toEqual([
        { kind: 'paused', track: 'both', startNs: 2 * SECOND, endNs: 3 * SECOND },
        missing('microphone', 4, 6),
        { kind: 'paused', track: 'both', startNs: 7 * SECOND, endNs: 9 * SECOND },
      ]);
    });

    it('calls the meeting track lost, not possibly lost, on whole-computer audio', async () => {
      put('meeting', '000000.opus', chunk(0, 0, 2, 'start'));
      put('meeting', '000001.opus', chunk(1, 5 * SECOND, 2, 'workerRestarted'));
      events([{ event: 'open', wholeComputer: true, seq: 1 }, restart(4)]);
      const { gaps } = await sealAudio(audio, dead);
      expect(gaps).toEqual([missing('meeting', 2, 5)]);
    });

    it('marks the start when nothing before the restart was saved', async () => {
      put('microphone', '000000.opus', chunk(0, 3 * SECOND, 2, 'workerRestarted'));
      events([OPENED, restart(3)]);
      const { gaps } = await sealAudio(audio, dead);
      expect(gaps).toEqual([missing('microphone', 0, 3)]);
    });

    it('marks the end when nothing after the restart was saved', async () => {
      put('microphone', '000000.opus', chunk(0, 0, 2, 'start'));
      events([OPENED, restart(6)]);
      const { gaps, endNs } = await sealAudio(audio, dead);
      expect(gaps).toEqual([missing('microphone', 2, 6)]);
      expect(endNs).toBe(6 * SECOND);
    });

    it('does not mark a restart during a pause as lost', async () => {
      put('microphone', '000000.opus', chunk(0, 0, 2, 'start'));
      put('microphone', '000001.opus', chunk(1, 8 * SECOND, 2, 'resume'));
      events([
        OPENED,
        { event: 'pause', atNs: 2 * SECOND, seq: 2 },
        OPENED,
        restart(5),
        { event: 'resume', atNs: 8 * SECOND, seq: 3 },
      ]);
      const { gaps } = await sealAudio(audio, dead);
      expect(gaps).toEqual([
        { kind: 'paused', track: 'both', startNs: 2 * SECOND, endNs: 8 * SECOND },
      ]);
    });

    it('leaves only the time around a pause taken while the worker was down', async () => {
      put('microphone', '000000.opus', chunk(0, 0, 2, 'start'));
      put('microphone', '000001.opus', chunk(1, 10 * SECOND, 2, 'workerRestarted'));
      events([
        OPENED,
        OPENED,
        restart(3),
        { event: 'pause', atNs: 4 * SECOND, seq: 3 },
        { event: 'resume', atNs: 6 * SECOND, seq: 4 },
      ]);
      const { gaps } = await sealAudio(audio, dead);
      expect(gaps).toEqual([
        missing('microphone', 2, 4),
        { kind: 'paused', track: 'both', startNs: 4 * SECOND, endNs: 6 * SECOND },
        missing('microphone', 6, 10),
      ]);
    });

    it('gives the same gaps when sealed twice', async () => {
      put('microphone', '000000.opus', chunk(0, 0, 2, 'start'));
      put('microphone', '000001.opus', chunk(1, 5 * SECOND, 2, 'workerRestarted'));
      events([OPENED, restart(4)]);
      const first = await sealAudio(audio, dead);
      expect((await sealAudio(audio, dead)).gaps).toEqual(first.gaps);
    });
  });

  it('marks a span after a sleep close as asleep, not lost', async () => {
    put('meeting', '000000.opus', chunk(0, 0, 2, 'start'));
    put('meeting', '000001.opus', chunk(1, 60 * SECOND, 2, 'wake'));
    logLine('meeting', [
      { file: '000000.opus', closeReason: 'sleep' },
      { file: '000001.opus', closeReason: 'stop' },
    ]);
    const { gaps } = await sealAudio(audio, dead);
    expect(gaps).toEqual([
      { kind: 'computerAsleep', track: 'meeting', startNs: 2 * SECOND, endNs: 60 * SECOND },
    ]);
  });

  it('rebuilds from chunks when the log is lost, with close details unknown', async () => {
    put('meeting', '000000.opus', chunk(0, 0, 2, 'start'));
    const { tracks } = await sealAudio(audio, dead);
    expect(tracks.meeting?.chunks[0]?.closeReason).toBe('unknown');
  });

  it('calls a clean stop ready, and removes the working files', async () => {
    for (const track of ['meeting', 'microphone'] as const) {
      put(track, '000000.opus', chunk(0, 0, 2, 'start'));
      logLine(track, [{ file: '000000.opus', closeReason: 'stop' }]);
    }
    events([stopEvent(2 * SECOND)]);
    writeFileSync(join(audio, 'writer.lock'), '');
    const { outcome, tracks } = await sealAudio(audio, dead);
    expect(outcome).toBe('ready');
    expect(tracks.meeting?.endedBy).toBe('stop');
    expect(existsSync(join(audio, 'meeting', 'chunks.log'))).toBe(false);
    expect(existsSync(join(audio, 'writer.lock'))).toBe(false);
    rmSync(audio, { recursive: true });
  });
});
