// Shared pieces of the mic-separation evaluation scripts: paths, sidecar runs, wav helpers.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  OVERSPLIT_THRESHOLD,
  SherpaWorker,
  embeddingSpans,
  micShortTurns,
  toolsIn,
  type MicWord,
  type ModelPaths,
  type RawSegment,
} from '../src/index.js';

export const root = process.env['SCRB_MIC_EVAL'] ?? 'D:/scrb-mic-slice2';
export const assets = process.env['SCRB_DEV_ASSETS'] ?? join(homedir(), 'scrb-dev-assets');
export const threads = Number(process.env['SCRB_MIC_THREADS'] ?? 2);
export const tools = toolsIn(join(root, 'tools'));
export const models: ModelPaths = {
  speechFinal: '',
  speechLive: '',
  vad: '',
  segmentation: join(
    assets,
    'models/sherpa-onnx/sherpa-onnx-pyannote-segmentation-3-0/model.int8.onnx',
  ),
  embedding: join(
    assets,
    'models/sherpa-onnx/3dspeaker_speech_eres2net_base_sv_zh-cn_3dspeaker_16k.onnx',
  ),
};
export const annDir = join(root, 'ann');

export interface Dump {
  source: string;
  startSec: number;
  durSec: number;
  threads: number;
  raw: RawSegment[];
  embedded: { segment: RawSegment; vector: number[] }[];
  words: MicWord[];
  shortVectors: (number[] | null)[];
  wallMs: number;
  diarizeMs: number;
  embedMs: number;
  cpuMs: number | null;
}

/** 16 kHz mono 16-bit PCM wav: the sample bytes. */
export function readPcm16(path: string): Int16Array {
  const buf = readFileSync(path);
  let p = 12;
  while (p + 8 <= buf.length) {
    const id = buf.toString('ascii', p, p + 4);
    const size = buf.readUInt32LE(p + 4);
    if (id === 'data') {
      const bytes = buf.subarray(p + 8, p + 8 + Math.min(size, buf.length - p - 8));
      return new Int16Array(
        bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + (bytes.length & ~1)),
      );
    }
    p += 8 + size + (size % 2);
  }
  throw new Error(`no data chunk in ${path}`);
}

export function writeWav16k(path: string, samples: Int16Array): void {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + samples.length * 2, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(16000, 24);
  h.writeUInt32LE(32000, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(samples.length * 2, 40);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    Buffer.concat([h, Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength)]),
  );
}

function sidecarCpuMs(): number | null {
  try {
    const out = execFileSync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        '(Get-Process scrb-sherpa -ErrorAction Stop | ForEach-Object { $_.TotalProcessorTime.TotalMilliseconds } | Measure-Object -Sum).Sum',
      ],
      { encoding: 'utf8' },
    );
    const v = Number(out.trim());
    return Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

export async function dump(
  inWav: string,
  outJson: string,
  startSec: number,
  durSec: number,
  wordsPath?: string,
): Promise<void> {
  const all = readPcm16(inWav);
  const from = Math.floor(startSec * 16000);
  const to = durSec > 0 ? Math.min(all.length, from + Math.floor(durSec * 16000)) : all.length;
  const slice = all.subarray(from, to);
  const wav = join(root, 'tmp', `dump-${process.pid}.wav`);
  writeWav16k(wav, slice);
  const t0 = Date.now();
  const w = await SherpaWorker.start(tools, models, threads);
  const t1 = Date.now();
  const raw = await w.diarizeFile(
    wav,
    Number(process.env['SCRB_MIC_THRESHOLD'] ?? OVERSPLIT_THRESHOLD),
  );
  const t2 = Date.now();
  const spans = embeddingSpans(raw);
  const vectors = await w.embedSpans(wav, spans);
  const words: MicWord[] = wordsPath ? JSON.parse(readFileSync(wordsPath, 'utf8')) : [];
  const shortVectors = await w.embedSpans(wav, micShortTurns(words));
  const t3 = Date.now();
  const cpuMs = sidecarCpuMs();
  await w.close();
  const result: Dump = {
    source: inWav,
    startSec,
    durSec: slice.length / 16000,
    threads,
    raw,
    embedded: spans.flatMap((s, i) => (vectors[i] ? [{ segment: s, vector: vectors[i] }] : [])),
    words,
    shortVectors,
    wallMs: t3 - t0,
    diarizeMs: t2 - t1,
    embedMs: t3 - t2,
    cpuMs,
  };
  mkdirSync(dirname(outJson), { recursive: true });
  writeFileSync(outJson, JSON.stringify(result));
  const min = result.durSec / 60;
  console.log(
    JSON.stringify({
      file: inWav.split(/[\\/]/).pop(),
      audioMin: +min.toFixed(2),
      wallSec: +(result.wallMs / 1000).toFixed(1),
      wallPerAudioMin: +(result.wallMs / 1000 / min).toFixed(2),
      cpuSecPerAudioMin: cpuMs === null ? null : +(cpuMs / 1000 / min).toFixed(2),
      clusters: new Set(raw.map((s) => s.speaker)).size,
    }),
  );
}

export const readDump = (p: string): Dump => JSON.parse(readFileSync(p, 'utf8')) as Dump;
