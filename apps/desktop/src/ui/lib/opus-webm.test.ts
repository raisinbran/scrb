import { describe, expect, it } from 'vitest';
import { parseOggOpus, webmCluster, webmInit } from './opus-webm.ts';

/** An Ogg Opus file with invented packets: the two header packets, then `audio`. */
function ogg(audio: number[][], granule: number, preSkip = 312): Uint8Array {
  const head = Uint8Array.from([
    ...'OpusHead'.split('').map((c) => c.charCodeAt(0)),
    1,
    1,
    preSkip & 255,
    preSkip >> 8,
    128,
    187,
    0,
    0,
    0,
    0,
    0,
  ]);
  const tags = Uint8Array.from('OpusTags'.split('').map((c) => c.charCodeAt(0)));
  const page = (packets: Uint8Array[], position: number) => {
    const lacing = packets.flatMap((p) => [
      ...Array(Math.floor(p.length / 255)).fill(255),
      p.length % 255,
    ]);
    const header = new Uint8Array(27);
    header.set([0x4f, 0x67, 0x67, 0x53]);
    new DataView(header.buffer).setUint32(6, position, true);
    header[26] = lacing.length;
    return [header, Uint8Array.from(lacing), ...packets];
  };
  const parts = [
    ...page([head], 0),
    ...page([tags], 0),
    ...page(
      audio.map((p) => Uint8Array.from(p)),
      granule,
    ),
  ];
  return Uint8Array.from(parts.flatMap((p) => [...p]));
}

const has = (bytes: Uint8Array, needle: number[]) =>
  bytes.some((_, i) => needle.every((value, k) => bytes[i + k] === value));

describe('opus to webm', () => {
  it('reads the packets, the pre-skip and how much of the last packet is unused', () => {
    const packets = [[1, 2, 3], new Array(300).fill(7), [9]];
    const chunk = parseOggOpus(ogg(packets, 3 * 960 - 100));
    expect(chunk.packets.map((p) => p.length)).toEqual([3, 300, 1]);
    expect(chunk.preSkip).toBe(312);
    expect(chunk.channels).toBe(1);
    expect(chunk.padding).toBe(100);
  });

  it('refuses anything that is not Ogg Opus', () => {
    expect(() => parseOggOpus(new Uint8Array(40))).toThrow('Not an Ogg stream.');
    const notOpus = ogg([[1]], 960);
    notOpus[27 + 1] = 0x58;
    expect(() => parseOggOpus(notOpus)).toThrow('Not an Opus stream.');
  });

  it('writes a header that names the codec and carries the Opus header', () => {
    const chunk = parseOggOpus(ogg([[1]], 960));
    const init = webmInit(chunk);
    expect([...init.subarray(0, 4)]).toEqual([0x1a, 0x45, 0xdf, 0xa3]);
    expect(
      has(
        init,
        [...'A_OPUS'].map((c) => c.charCodeAt(0)),
      ),
    ).toBe(true);
    expect(has(init, [...chunk.head])).toBe(true);
  });

  it('trims the last packet only when it carries unused samples', () => {
    const padded = webmCluster(parseOggOpus(ogg([[1], [2]], 2 * 960 - 100)));
    const exact = webmCluster(parseOggOpus(ogg([[1], [2]], 2 * 960)));
    const discard = [0x75, 0xa2];
    expect(has(padded, discard)).toBe(true);
    expect(has(exact, discard)).toBe(false);
    expect([...padded.subarray(0, 4)]).toEqual([0x1f, 0x43, 0xb6, 0x75]);
  });
});
