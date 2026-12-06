import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { readFile, writeFile } from 'node:fs/promises';

const [sourcePath, outputPath] = process.argv.slice(2);
if (!sourcePath || !outputPath) {
  throw new Error('Usage: node extract.mjs <AMI-source-wav> <output-wav>');
}

const source = await readFile(sourcePath);
const sourceHash = createHash('sha256').update(source).digest('hex');
if (sourceHash !== '3e2560b19bee6952c7c7ce041b0f1ea8a7ea9468044c4eea79d2a2c67e24ab0f') {
  throw new Error(`Unexpected AMI source SHA-256: ${sourceHash}`);
}

let format;
let samples;
for (let offset = 12; offset + 8 <= source.length;) {
  const id = source.toString('ascii', offset, offset + 4);
  const length = source.readUInt32LE(offset + 4);
  const start = offset + 8;
  if (start + length > source.length) throw new Error(`Invalid WAV ${id} chunk`);
  if (id === 'fmt ') format = source.subarray(start, start + length);
  if (id === 'data') {
    samples = source.subarray(start, start + length);
    break;
  }
  offset = start + length + (length % 2);
}

if (!format || !samples) throw new Error('WAV must contain fmt and data chunks');
const encoding = {
  type: format.readUInt16LE(0),
  channels: format.readUInt16LE(2),
  sampleRate: format.readUInt32LE(4),
  byteRate: format.readUInt32LE(8),
  blockAlign: format.readUInt16LE(12),
  bitsPerSample: format.readUInt16LE(14),
};
if (
  encoding.type !== 1 ||
  encoding.channels !== 1 ||
  encoding.sampleRate !== 16000 ||
  encoding.bitsPerSample !== 16 ||
  encoding.blockAlign !== 2 ||
  encoding.byteRate !== 32000
) {
  throw new Error(`Unexpected AMI source PCM format: ${JSON.stringify(encoding)}`);
}

const data = samples.subarray(10 * encoding.byteRate, 45 * encoding.byteRate);
if (data.length !== 35 * encoding.byteRate)
  throw new Error('AMI source is shorter than 45 seconds');
const header = Buffer.alloc(44);
header.write('RIFF', 0, 'ascii');
header.writeUInt32LE(36 + data.length, 4);
header.write('WAVE', 8, 'ascii');
header.write('fmt ', 12, 'ascii');
header.writeUInt32LE(16, 16);
header.writeUInt16LE(encoding.type, 20);
header.writeUInt16LE(encoding.channels, 22);
header.writeUInt32LE(encoding.sampleRate, 24);
header.writeUInt32LE(encoding.byteRate, 28);
header.writeUInt16LE(encoding.blockAlign, 32);
header.writeUInt16LE(encoding.bitsPerSample, 34);
header.write('data', 36, 'ascii');
header.writeUInt32LE(data.length, 40);
const clip = Buffer.concat([header, data]);
await writeFile(outputPath, clip);
console.log(
  `Wrote ${clip.length} bytes; SHA-256 ${createHash('sha256').update(clip).digest('hex')}`,
);
