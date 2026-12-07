/**
 * Turns the Ogg Opus chunks the backend stores into WebM, which is what a MediaSource accepts.
 * The packets are copied as they are; only the container around them changes.
 */

const OGG_HEADER = 27;
const OPUS_RATE = 48_000;
const OPUS_FRAME = 960;
const FRAME_MS = 20;
const HEAD_MIN = 19;
const OGG_MAGIC = 0x4f676753;

export interface OpusChunk {
  /** The `OpusHead` packet, which becomes the track's codec private data. */
  head: Uint8Array;
  channels: number;
  /** Samples at 48 kHz the decoder discards at the start. */
  preSkip: number;
  /** Audio packets, 20 ms each. */
  packets: Uint8Array[];
  /** Samples at 48 kHz the last packet carries beyond the end of the audio. */
  padding: number;
}

function concat(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** Reads the packets of a one-stream Ogg Opus file. Throws when it is not one. */
export function parseOggOpus(bytes: Uint8Array): OpusChunk {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const packets: Uint8Array[] = [];
  let pending: Uint8Array[] = [];
  let granule = 0;
  let at = 0;
  while (at + OGG_HEADER <= bytes.length) {
    if (view.getUint32(at) !== OGG_MAGIC) throw new Error('Not an Ogg stream.');
    granule = view.getUint32(at + 6, true) + view.getUint32(at + 10, true) * 2 ** 32;
    const lacing = bytes.subarray(at + OGG_HEADER, at + OGG_HEADER + bytes[at + 26]!);
    let position = at + OGG_HEADER + lacing.length;
    for (const length of lacing) {
      pending.push(bytes.subarray(position, position + length));
      position += length;
      if (length < 255) {
        packets.push(concat(pending));
        pending = [];
      }
    }
    at = position;
  }
  const head = packets[0];
  if (
    !head ||
    head.length < HEAD_MIN ||
    String.fromCharCode(...head.subarray(0, 8)) !== 'OpusHead'
  ) {
    throw new Error('Not an Opus stream.');
  }
  const audio = packets.slice(2);
  return {
    head,
    channels: head[9]!,
    preSkip: new DataView(head.buffer, head.byteOffset).getUint16(10, true),
    packets: audio,
    padding: Math.max(0, audio.length * OPUS_FRAME - granule),
  };
}

function id(value: number): Uint8Array {
  const out: number[] = [];
  for (let rest = value; rest > 0; rest = Math.floor(rest / 256)) out.unshift(rest % 256);
  return Uint8Array.from(out);
}

function sizeOf(length: number): Uint8Array {
  const out = new Uint8Array(8);
  out[0] = 1;
  for (let i = 7, rest = length; i > 0; i--, rest = Math.floor(rest / 256)) out[i] = rest % 256;
  return out;
}

function element(name: number, ...children: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const body = concat(children);
  return concat([id(name), sizeOf(body.length), body]);
}

function uint(value: number): Uint8Array {
  const out: number[] = [];
  let rest = value;
  do {
    out.unshift(rest % 256);
    rest = Math.floor(rest / 256);
  } while (rest > 0);
  return Uint8Array.from(out);
}

function float32(value: number): Uint8Array {
  const view = new DataView(new ArrayBuffer(4));
  view.setFloat32(0, value);
  return new Uint8Array(view.buffer);
}

function int64(value: number): Uint8Array {
  const view = new DataView(new ArrayBuffer(8));
  view.setBigInt64(0, BigInt(value));
  return new Uint8Array(view.buffer);
}

const nanoseconds = (samples: number) => Math.round((samples / OPUS_RATE) * 1e9);
const text = (value: string) => new TextEncoder().encode(value);

/** The WebM header with no audio yet: append it once, before any cluster. */
export function webmInit({ head, channels, preSkip }: OpusChunk): Uint8Array<ArrayBuffer> {
  const header = element(
    0x1a45dfa3,
    element(0x4286, uint(1)),
    element(0x42f7, uint(1)),
    element(0x42f2, uint(4)),
    element(0x42f3, uint(8)),
    element(0x4282, text('webm')),
    element(0x4287, uint(2)),
    element(0x4285, uint(2)),
  );
  const info = element(0x1549a966, element(0x2ad7b1, uint(1_000_000)));
  const track = element(
    0xae,
    element(0xd7, uint(1)),
    element(0x73c5, uint(1)),
    element(0x83, uint(2)),
    element(0x86, text('A_OPUS')),
    element(0x56aa, uint(nanoseconds(preSkip))),
    element(0x56bb, uint(80_000_000)),
    element(0x63a2, head),
    element(0xe1, element(0xb5, float32(OPUS_RATE)), element(0x9f, uint(channels))),
  );
  // The segment's size is unknown (all ones), because more clusters follow.
  const open = Uint8Array.from([1, 255, 255, 255, 255, 255, 255, 255]);
  return concat([header, id(0x18538067), open, info, element(0x1654ae6b, track)]);
}

/** One chunk's audio, starting at the source buffer's current `timestampOffset`. */
export function webmCluster({ packets, padding }: OpusChunk): Uint8Array<ArrayBuffer> {
  const last = packets.length - 1;
  const blocks = packets.map((packet, index) => {
    const at = index * FRAME_MS;
    const block = concat([Uint8Array.from([0x81, at >> 8, at & 255, 0x80]), packet]);
    // The last packet's unused tail is trimmed, so the chunk ends where its audio does.
    return index === last && padding > 0
      ? element(0xa0, element(0xa1, block), element(0x75a2, int64(nanoseconds(padding))))
      : element(0xa3, block);
  });
  return element(0x1f43b675, element(0xe7, uint(0)), ...blocks);
}
