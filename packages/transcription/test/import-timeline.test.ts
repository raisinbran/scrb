// @vitest-environment node
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  chunksOnDecodedTimeline,
  correctImportedChunkTiming,
  importedChunkManifest,
} from '../src/importFile.js';
import { readOpusPlayedSamples } from '../src/ogg.js';

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

/** An invented Ogg Opus file: a header, tags, then 20 ms packets (config 15) split over pages. */
function opusFile(preSkip: number, packets: number): Buffer {
  const page = (laces: number[], body: Buffer): Buffer => {
    const head = Buffer.alloc(27 + laces.length);
    head.write('OggS', 0, 'ascii');
    head[26] = laces.length;
    laces.forEach((lace, i) => (head[27 + i] = lace));
    return Buffer.concat([head, body]);
  };
  const header = Buffer.alloc(19);
  header.write('OpusHead', 0, 'ascii');
  header.writeUInt16LE(preSkip, 10);
  const tags = Buffer.from('OpusTags');
  const audio = Buffer.concat(Array.from({ length: packets }, () => Buffer.from([0x78, 1, 2])));
  const half = Math.floor(packets / 2);
  return Buffer.concat([
    page([19], header),
    page([8], tags),
    page(Array(half).fill(3), audio.subarray(0, half * 3)),
    page(Array(packets - half).fill(3), audio.subarray(half * 3)),
  ]);
}

async function importFolder(listedMs: number[], packets: number[]) {
  const root = await mkdtemp(join(tmpdir(), 'scrb-import-timeline-'));
  roots.push(root);
  const folder = join(root, 'audio', 'meeting');
  await mkdir(folder, { recursive: true });
  let start = 0;
  const chunks = listedMs.map((durationMs, index) => {
    const path = join(folder, `${String(index).padStart(6, '0')}.opus`);
    const chunk = { path, startMs: start, durationMs };
    start += durationMs;
    return chunk;
  });
  for (const [index, chunk] of chunks.entries()) {
    await writeFile(chunk.path, opusFile(index === 0 ? 312 : 0, packets[index]!));
  }
  const manifest = importedChunkManifest(
    chunks,
    chunks.map((_, i) => (i === 0 ? 312 : 0)),
  );
  await writeFile(join(folder, 'chunks.json'), JSON.stringify(manifest));
  return { folder, chunks };
}

describe('imported chunk timeline', () => {
  it('counts the samples a decoder plays, less the pre-skip', async () => {
    const root = await mkdtemp(join(tmpdir(), 'scrb-import-timeline-'));
    roots.push(root);
    await writeFile(join(root, 'a.opus'), opusFile(312, 250));
    await writeFile(join(root, 'b.opus'), opusFile(0, 249));
    expect(await readOpusPlayedSamples(join(root, 'a.opus'))).toBe(250 * 960 - 312);
    expect(await readOpusPlayedSamples(join(root, 'b.opus'))).toBe(249 * 960);
  });

  it('places each chunk after the audio really played before it', async () => {
    const { chunks } = await importFolder([5000, 5007, 5007], [250, 250, 249]);
    const placed = await chunksOnDecodedTimeline(chunks);
    expect(placed.map((c) => c.startMs)).toEqual([0, 4994, 4994 + 5000]);
    expect(placed.map((c) => c.durationMs)).toEqual([4994, 5000, 4980]);
  });

  it('corrects an old import once and leaves a correct one alone', async () => {
    const { folder } = await importFolder([5000, 5007, 5007], [250, 250, 249]);
    expect(await correctImportedChunkTiming(folder)).toBe(true);
    const manifest = JSON.parse(await readFile(join(folder, 'chunks.json'), 'utf8')) as {
      endNs: number;
      chunks: Array<{ startNs: number; endNs: number; file: string }>;
    };
    expect(manifest.chunks.map((c) => c.startNs / 1e6)).toEqual([0, 4994, 9994]);
    expect(manifest.chunks.at(-1)?.endNs).toBe(14_974_000_000);
    expect(manifest.endNs).toBe(14_974_000_000);
    expect(await correctImportedChunkTiming(folder)).toBe(false);
  });

  it('does not touch a recorded meeting', async () => {
    const { folder } = await importFolder([5000], [250]);
    const path = join(folder, 'chunks.json');
    const manifest = JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>;
    await writeFile(path, JSON.stringify({ ...manifest, origin: 'recorded' }));
    expect(await correctImportedChunkTiming(folder)).toBe(false);
  });
});
