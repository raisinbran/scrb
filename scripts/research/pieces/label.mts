// Labels speakers in one 16 kHz mono WAV (44-byte header), whole or in pieces, with the app's own code.
// Usage: tsx label.mts <wav> <0 | times ten minutes> <out folder> <name>
// Env: SCRB_BIN (scrb-sherpa, whisper-vad-speech-segments), SCRB_SEG, SCRB_EMB, SCRB_VAD.
// Writes <out>/asis/<name>.txt and, for pieces, <out>/joined/<name>.txt: the follow-up named in the
// plan, where voices that sound alike are joined across pieces before the short-speaker rules.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { wavHeader } from '../../../packages/transcription/src/audio.js';
import {
  decideSpeakers,
  OVERSPLIT_THRESHOLD,
} from '../../../packages/transcription/src/finalPass.js';
import { pieceCuts } from '../../../packages/transcription/src/finalPieces.js';
import { SherpaWorker, type RawSegment } from '../../../packages/transcription/src/sherpa.js';
import {
  dot,
  embeddingSpans,
  RELABEL_DEFAULTS,
  unit,
} from '../../../packages/transcription/src/speakers.js';
import { detectSpeech } from '../../../packages/transcription/src/whisper.js';

type Embedded = { segment: RawSegment; vector: number[] };
const [wav, times, out, name] = process.argv.slice(2) as [string, string, string, string];
const env = (key: string) => process.env[key]!;
const tools = {
  sherpaSidecar: join(env('SCRB_BIN'), 'scrb-sherpa'),
  whisperVad: join(env('SCRB_BIN'), 'whisper-vad-speech-segments'),
} as never;
const models = { segmentation: env('SCRB_SEG'), embedding: env('SCRB_EMB') } as never;

const audio = readFileSync(wav);
if (audio.toString('ascii', 36, 40) !== 'data') throw new Error('expected a 44-byte WAV header');
const pcm = audio.subarray(44);
const durationMs = Math.floor(pcm.length / 32);

const scale = Number(times);
let cuts = [0, durationMs];
if (scale > 0) {
  const speech = await detectSpeech(tools, env('SCRB_VAD'), wav);
  // The app's rule with its 8 to 12 minute window stretched `scale` times.
  cuts = pieceCuts(
    speech.map((s) => ({ startMs: s.startMs / scale, endMs: s.endMs / scale })),
    durationMs / scale,
  ).map((ms) => Math.round(ms * scale));
}

const raw: RawSegment[] = [];
const embedded: Embedded[] = [];
let speakers = 0;
const seconds: number[] = [];
for (let i = 0; i + 1 < cuts.length; i++) {
  const [from, to] = [cuts[i]!, cuts[i + 1]!];
  let path = wav;
  if (cuts.length > 2) {
    path = join(out, `${name}-piece.wav`);
    mkdirSync(out, { recursive: true });
    const part = pcm.subarray(from * 32, i + 2 === cuts.length ? pcm.length : to * 32);
    writeFileSync(path, Buffer.concat([wavHeader(part.length), part]));
  }
  const started = Date.now();
  const sherpa = await SherpaWorker.start(tools, models, 4);
  const found = await sherpa.diarizeFile(path, OVERSPLIT_THRESHOLD);
  const spans = embeddingSpans(found);
  const vectors = await sherpa.embedSpans(path, spans);
  await sherpa.close();
  seconds.push(Math.round((Date.now() - started) / 1000));
  if (path !== wav) rmSync(path);
  const place = (s: RawSegment): RawSegment => ({
    start: s.start + from / 1000,
    end: s.end + from / 1000,
    speaker: s.speaker + speakers,
  });
  raw.push(...found.map(place));
  spans.forEach((s, k) => {
    if (vectors[k]) embedded.push({ segment: place(s), vector: vectors[k] });
  });
  speakers += found.reduce((most, s) => Math.max(most, s.speaker + 1), 0);
}

/** Joins the closest pair of voices, again and again, while it is at or above the merge line. */
function joinVoices(): Map<number, number> {
  const groups = new Map<number, { members: number[]; sum: number[] }>();
  for (const { segment, vector } of embedded) {
    const group = groups.get(segment.speaker) ?? {
      members: [segment.speaker],
      sum: vector.map(() => 0),
    };
    vector.forEach((v, k) => (group.sum[k]! += v * (segment.end - segment.start)));
    groups.set(segment.speaker, group);
  }
  const list = [...groups.values()];
  const units = list.map((g) => unit(g.sum));
  for (;;) {
    let best = { i: -1, j: -1, sim: RELABEL_DEFAULTS.mergeLine as number };
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const sim = dot(units[i]!, units[j]!);
        if (sim >= best.sim) best = { i, j, sim };
      }
    if (best.i < 0) break;
    const [a, b] = [list[best.i]!, list[best.j]!];
    a.members.push(...b.members);
    b.sum.forEach((v, k) => (a.sum[k]! += v));
    units[best.i] = unit(a.sum);
    list.splice(best.j, 1);
    units.splice(best.j, 1);
  }
  return new Map(list.flatMap((g) => g.members.map((m) => [m, g.members[0]!] as const)));
}

function write(folder: string, segments: RawSegment[], voices: Embedded[]): number {
  const decided = decideSpeakers(segments, voices);
  mkdirSync(join(out, folder), { recursive: true });
  writeFileSync(
    join(out, folder, `${name}.txt`),
    decided.spans.map((s) => `${s.startMs / 1000} ${s.endMs / 1000} ${s.speakerId}\n`).join(''),
  );
  return decided.speakers.length;
}

const found = write('asis', raw, embedded);
let joined: number | null = null;
if (scale > 0) {
  const map = joinVoices();
  const renamed = (s: RawSegment) => ({ ...s, speaker: map.get(s.speaker) ?? s.speaker });
  joined = write(
    'joined',
    raw.map(renamed),
    embedded.map((e) => ({ ...e, segment: renamed(e.segment) })),
  );
}
const minutes = cuts.slice(1).map((c, i) => Math.round((c - cuts[i]!) / 6000) / 10);
console.log(JSON.stringify({ name, minutes, seconds, voices: speakers, found, joined }));
