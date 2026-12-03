// @vitest-environment node
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readPages } from '@scrb/app-core';
import { oggCrc } from '@scrb/transcription';
import {
  applyOpusPreSkip,
  createAudioExportHandlers,
  loadAudioTimeline,
  saveAudioWav,
  type AudioExportMeeting,
  type AudioExportRequest,
} from './export-audio.ts';

const ns = (frame: number) => Math.round((frame * 1e9) / 48_000);
const chunk = (file: string, start: number, end: number) => ({
  file,
  startNs: ns(start),
  endNs: ns(end),
  preSkip: 312,
});
const request: AudioExportRequest = {
  exportId: 'test-export',
  meetingId: 'meeting-1',
  format: 'wav',
  microphone: true,
  meeting: true,
  mixed: true,
};

function page(payload: Buffer, granule: number, flags: number, seq: number) {
  const result = Buffer.alloc(28 + payload.length);
  result.write('OggS');
  result[5] = flags;
  result.writeBigUInt64LE(BigInt(granule), 6);
  result.writeUInt32LE(1, 14);
  result.writeUInt32LE(seq, 18);
  result[26] = 1;
  result[27] = payload.length;
  payload.copy(result, 28);
  result.writeUInt32LE(oggCrc(result), 22);
  return result;
}

function taggedChunk() {
  const head = Buffer.alloc(19);
  head.write('OpusHead');
  head[8] = 1;
  head[9] = 1;
  head.writeUInt16LE(312, 10);
  const comment = Buffer.from(`START_NS=${ns(4)}`);
  const tags = Buffer.alloc(20 + comment.length);
  tags.write('OpusTags');
  tags.writeUInt32LE(1, 12);
  tags.writeUInt32LE(comment.length, 16);
  comment.copy(tags, 20);
  return Buffer.concat([page(head, 0, 2, 0), page(tags, 0, 0, 1), page(Buffer.of(0), 314, 4, 2)]);
}

describe('audio WAV export', () => {
  let root: string;
  let destination: string;
  let microphone: string;
  let meetingTrack: string;
  let meeting: AudioExportMeeting;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'scribe-export-audio-'));
    const folder = join(root, '2026-12-02 Fixture');
    microphone = join(folder, 'audio', 'microphone');
    meetingTrack = join(folder, 'audio', 'meeting');
    destination = join(root, 'out');
    await Promise.all(
      [microphone, meetingTrack, destination].map((path) => mkdir(path, { recursive: true })),
    );
    meeting = { folder, status: 'ready', durationMs: 0 };
    await Promise.all([
      writeFile(
        join(microphone, 'chunks.json'),
        JSON.stringify({
          endNs: ns(9),
          chunks: [chunk('000000.opus', 5, 8), chunk('000001.opus', 1, 3)],
          gaps: [{ startNs: ns(6), endNs: ns(7) }],
        }),
      ),
      writeFile(
        join(meetingTrack, 'chunks.json'),
        JSON.stringify({
          origin: 'imported',
          endNs: ns(6),
          chunks: [chunk('000005.opus', 2, 6)],
          gaps: [],
        }),
      ),
    ]);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  const decode = async (path: string, preSkip: number) => {
    expect(preSkip).toBe(312);
    const values = path.endsWith('000005.opus')
      ? [200, 200, 200, 200]
      : path.endsWith('000001.opus')
        ? [100, 100]
        : [300, 300, 300];
    const pcm = Buffer.alloc(values.length * 2);
    values.forEach((value, index) => pcm.writeInt16LE(value, index * 2));
    return pcm;
  };

  async function samples(name: string) {
    const wav = await readFile(join(destination, name));
    expect(wav.readUInt32LE(24)).toBe(48_000);
    expect(wav.readUInt32LE(40)).toBe(18);
    expect(wav.length).toBe(62);
    return Array.from({ length: 9 }, (_, index) => wav.readInt16LE(44 + index * 2));
  }

  it('places out-of-order chunks at their stamps and silences explicit and implicit gaps', async () => {
    const names = await saveAudioWav(
      meeting,
      destination,
      request,
      decode,
      new AbortController().signal,
      vi.fn(),
    );
    expect(names).toEqual([
      '2026-12-02 Fixture - microphone.wav',
      '2026-12-02 Fixture - meeting.wav',
      '2026-12-02 Fixture - mixed.wav',
    ]);
    expect(await samples(names[0]!)).toEqual([0, 100, 100, 0, 0, 300, 0, 300, 0]);
    expect(await samples(names[1]!)).toEqual([0, 0, 200, 200, 200, 200, 0, 0, 0]);
    expect(await samples(names[2]!)).toEqual([0, 50, 150, 100, 100, 250, 0, 150, 0]);
    expect((await readdir(destination)).sort()).toEqual([...names].sort());
  });

  it('reads pre-skip and start tags without changing the source or touching unlisted files', async () => {
    const unsealed = join(root, 'unsealed');
    await mkdir(join(unsealed, 'damaged'), { recursive: true });
    const original = taggedChunk();
    await writeFile(join(unsealed, '000034.opus'), original);
    await writeFile(join(unsealed, '000035.opus.part'), 'unfinished');
    await writeFile(join(unsealed, 'damaged', '000036.opus'), 'broken');
    const timeline = await loadAudioTimeline(unsealed, new AbortController().signal);
    expect(timeline.chunks).toEqual([chunk('000034.opus', 4, 6)]);
    const corrected = applyOpusPreSkip(original, 0);
    const [head] = readPages(corrected);
    expect(corrected.readUInt16LE(head!.bodyStart + 10)).toBe(0);
    expect(original.readUInt16LE(head!.bodyStart + 10)).toBe(312);
    expect(await readFile(join(unsealed, '000034.opus'))).toEqual(original);
  });

  it('cleans up staged files when a job is cancelled or decoding fails', async () => {
    const controller = new AbortController();
    await expect(
      saveAudioWav(meeting, destination, request, decode, controller.signal, () =>
        controller.abort(),
      ),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(await readdir(destination)).toEqual([]);
    const fail = vi.fn(decode).mockRejectedValueOnce(new Error('fixture decode failure'));
    await expect(
      saveAudioWav(meeting, destination, request, fail, new AbortController().signal, vi.fn()),
    ).rejects.toThrow('fixture decode failure');
    expect(await readdir(destination)).toEqual([]);
  });

  it.each(['recording', 'paused', 'finalPassRunning', 'importing'] as const)(
    'refuses %s before opening the folder picker',
    async (status) => {
      const pickFolder = vi.fn(async () => destination);
      const handlers = createAudioExportHandlers({
        getMeeting: async () => ({ ...meeting, status }),
        pickFolder,
        decode,
        emitProgress: vi.fn(),
        showItemInFolder: vi.fn(),
      });
      expect(await handlers.exportAudio(request)).toMatchObject({ status: 'failed' });
      expect(pickFolder).not.toHaveBeenCalled();
    },
  );
});
