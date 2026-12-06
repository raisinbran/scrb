import { open, readFile } from 'node:fs/promises';

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let b = 0; b < 8; b++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
    table[i] = r >>> 0;
  }
  return table;
})();

export function oggCrc(page: Uint8Array): number {
  let crc = 0;
  for (const byte of page) crc = ((crc << 8) ^ CRC_TABLE[((crc >>> 24) ^ byte) & 0xff]!) >>> 0;
  return crc;
}

/** Size of the first Ogg page, read from its segment table. */
function firstPageSize(head: Buffer): number {
  const segments = head[26]!;
  let size = 27 + segments;
  for (let i = 0; i < segments; i++) size += head[27 + i]!;
  return size;
}

/** Reads the actual encoder pre-skip from a finished imported Ogg chunk. */
export async function readOpusPreSkip(path: string): Promise<number> {
  const file = await open(path, 'r');
  try {
    const head = Buffer.alloc(4096);
    const { bytesRead } = await file.read(head, 0, head.length, 0);
    if (bytesRead < 38 || head.toString('ascii', 0, 4) !== 'OggS') {
      throw new Error('not an Ogg Opus file');
    }
    const size = firstPageSize(head);
    const payload = 27 + head[26]!;
    if (size > bytesRead || head.toString('ascii', payload, payload + 8) !== 'OpusHead') {
      throw new Error('missing Opus header');
    }
    return head.readUInt16LE(payload + 10);
  } finally {
    await file.close();
  }
}

/**
 * Sets an Ogg Opus file's pre-skip to zero.  The chunks of one encode are a
 * continuous stream, but the segment muxer stamps every file with the encoder's
 * lookahead, so each lone decode would drop 6.5 ms that nothing else holds.
 * Only the first chunk should skip it.
 */
export async function clearPreSkip(path: string): Promise<void> {
  const file = await open(path, 'r+');
  try {
    const head = Buffer.alloc(4096);
    const { bytesRead } = await file.read(head, 0, head.length, 0);
    const size = firstPageSize(head);
    const payload = 27 + head[26]!;
    if (bytesRead < size || head.toString('ascii', payload, payload + 8) !== 'OpusHead') {
      throw new Error('not an Ogg Opus file');
    }
    const page = head.subarray(0, size);
    page.writeUInt16LE(0, payload + 10);
    page.writeUInt32LE(0, 22);
    page.writeUInt32LE(oggCrc(page), 22);
    await file.write(page, 0, size, 0);
  } finally {
    await file.close();
  }
}

/** Samples at 48 kHz that one Opus packet decodes to, from its table-of-contents byte. */
function packetSamples(toc: number, next: number | undefined): number {
  const config = toc >> 3;
  const frameUs =
    config < 12
      ? [10_000, 20_000, 40_000, 60_000][config % 4]!
      : config < 16
        ? [10_000, 20_000][config % 2]!
        : [2_500, 5_000, 10_000, 20_000][config % 4]!;
  const code = toc & 3;
  const frames = code === 0 ? 1 : code === 3 ? (next ?? 1) & 0x3f : 2;
  return (frames * frameUs * 48) / 1000;
}

/**
 * Samples a decoder plays from a finished Ogg Opus file: every audio packet's length, less the
 * pre-skip in the header. Page granule positions are not usable for this, because the segment
 * muxer starts them at an offset that differs between chunks.
 */
export async function readOpusPlayedSamples(path: string): Promise<number> {
  const data = await readFile(path);
  let samples = 0;
  let packets = 0;
  let starts = true;
  let preSkip = 0;
  for (let at = 0; at + 27 <= data.length && data.toString('latin1', at, at + 4) === 'OggS';) {
    const count = data[at + 26]!;
    let body = at + 27 + count;
    for (let i = 0; i < count; i++) {
      const lace = data[at + 27 + i]!;
      if (starts) {
        if (packets === 0) preSkip = data.readUInt16LE(body + 10);
        else if (packets >= 2) samples += packetSamples(data[body]!, data[body + 1]);
        packets += 1;
      }
      starts = lace < 255;
      body += lace;
    }
    at = body;
  }
  if (packets < 3) throw new Error('not an Ogg Opus file');
  return Math.max(0, samples - preSkip);
}
