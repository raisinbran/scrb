// Mic-separation evaluation harness (slice 2 of docs/plans/mic-track-speaker-separation-20261128.md).
// Numbers only; audio, caches and outputs live outside git (SCRB_MIC_EVAL, default D:/scrb-mic-slice2).
//   npx tsx scripts/eval-mic-separation.ts <command> ...
//   dump <in.wav> <out.json> [startSec durSec [words.json]]   sidecar run, cached
//   single <meeting> <channel> <startSec> <durSec>            one single-speaker piece (test 2)
//   single-summary <dir> <dev|held|all> [rulesJson]           false-split count (test 2)
//   mixbuild <dev|held|all> <count> <seed>                    two-voice mixes (tests 3, 6)
//   mixdump <id>                                              diarize one mix
//   mixscore <dir> [rulesJson]                                tests 3 and 6 numbers
// `dump` runs the real scrb-sherpa sidecar (final-pass threshold, every span of 1.5 s or more
// embedded, plus the short-turn windows of rule 1b) and caches the result, so the pure decision
// (decideMicSpeakers) can be re-run offline with different rules.  Annotation words stand in for
// the Whisper words of the final pass; that makes the harness independent of transcription.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { MIC_RULES, decideMicSpeakers, type MicWord } from '../src/index.js';
import { annDir, dump, readDump, readPcm16, root, writeWav16k, type Dump } from './micEvalCore.js';
import {
  CHANNEL_LETTER,
  loadWords,
  mixTruth,
  planMix,
  rng,
  scoreMix,
  splitOf,
  turnsOf,
  windowWords,
  type Insert,
  type TruthWord,
} from './micEvalLib.js';

const decideDump = (d: Dump, rules: Record<string, number>) =>
  decideMicSpeakers({
    raw: d.raw,
    embedded: d.embedded,
    words: d.words,
    shortTurnVectors: d.shortVectors,
    meetingSpeakerCount: 0,
    rules,
  });
const ami = (m: string, ch: number): string => join(root, 'ami', `${m}.Headset-${ch}.wav`);

/** Single-speaker piece: annotation words of that channel's speaker are the kept words. */
function singleSpec(m: string, ch: number, startSec: number, durSec: number) {
  const words = windowWords(
    loadWords(annDir, m, CHANNEL_LETTER[ch]!),
    startSec * 1000,
    (startSec + durSec) * 1000,
  );
  const stem = join(root, 'single', `${m}.${ch}.${startSec}`);
  mkdirSync(dirname(stem), { recursive: true });
  writeFileSync(`${stem}.words.json`, JSON.stringify(words));
  return { stem };
}

function summarizeSingle(dir: string, split: string, rules: Record<string, number>): void {
  let n = 0;
  let falseSplits = 0;
  const detail: string[] = [];
  for (const f of readdirSync(dir).filter(
    (x) => x.endsWith('.json') && !x.endsWith('.words.json'),
  )) {
    if (split !== 'all' && splitOf(f.slice(0, 7)) !== split) continue;
    const d = readDump(join(dir, f));
    const dec = decideDump(d, rules);
    n++;
    const total = d.words.reduce((s, w) => s + w.endMs - w.startMs, 0);
    const extra = dec
      ? dec.ids.reduce(
          (s, id, i) => s + (id === 'you' ? 0 : d.words[i]!.endMs - d.words[i]!.startMs),
          0,
        )
      : 0;
    if (extra > 0) {
      falseSplits++;
      detail.push(`${f} extraShare=${(extra / total).toFixed(3)}`);
    }
  }
  console.log(
    JSON.stringify({ split, files: n, falseSplits, rate: n ? falseSplits / n : null, detail }),
  );
}

function mixbuild(split: string, count: number, seed: number): void {
  const rand = rng(seed);
  const meetings = readdirSync(join(root, 'ami'))
    .map((f) => /^(\w+)\.Headset-(\d)\.wav$/.exec(f))
    .filter((m): m is RegExpExecArray => !!m && (split === 'all' || splitOf(m[1]!) === split))
    .map((m) => ({ m: m[1]!, ch: Number(m[2]) }));
  const shares = [0.1, 0.25, 0.5];
  const overlaps = [0, 0.1];
  const windowMs = 300_000;
  const cases: { id: string; owner: string; guest: string; share: number; overlap: number }[] = [];
  for (let i = 0; i < count; i++) {
    const o = meetings[Math.floor(rand() * meetings.length)]!;
    const pool = meetings.filter((x) => x.m.slice(0, 6) !== o.m.slice(0, 6));
    const guest = pool[Math.floor(rand() * pool.length)]!;
    const share = shares[i % 3]!;
    const overlap = overlaps[Math.floor(i / 3) % 2]!;
    const id = `mix${String(i).padStart(2, '0')}-${o.m}.${o.ch}-${guest.m}.${guest.ch}-s${share}-o${overlap}`;
    const ownerAll = loadWords(annDir, o.m, CHANNEL_LETTER[o.ch]!);
    const guestAll = loadWords(annDir, guest.m, CHANNEL_LETTER[guest.ch]!);
    const ownerS = readPcm16(ami(o.m, o.ch));
    const guestS = readPcm16(ami(guest.m, guest.ch));
    // The owner's busiest 5 minutes.
    let start = 0;
    let best = -1;
    for (let t = 0; t + windowMs <= ownerS.length / 16; t += 30_000) {
      const c = ownerAll.filter((w) => w.startMs >= t && w.endMs <= t + windowMs).length;
      if (c > best) {
        best = c;
        start = t;
      }
    }
    const ow = windowWords(ownerAll, start, start + windowMs);
    const inserts: Insert[] = planMix(windowMs, turnsOf(guestAll), share, overlap, rand);
    const truth: TruthWord[] = mixTruth(ow, guestAll, inserts, overlap);
    const mix = new Int16Array(windowMs * 16);
    for (let k = 0; k < mix.length; k++) mix[k] = ownerS[start * 16 + k] ?? 0;
    for (const ins of inserts) {
      const len = ins.srcEndMs - ins.srcStartMs;
      const deadEnd = ins.atMs + len - Math.round(len * overlap);
      for (let k = ins.atMs * 16; k < deadEnd * 16; k++) mix[k] = 0;
      for (let k = 0; k < len * 16; k++) {
        const j = ins.atMs * 16 + k;
        if (j < mix.length) {
          mix[j] = Math.max(
            -32768,
            Math.min(32767, mix[j]! + (guestS[ins.srcStartMs * 16 + k] ?? 0)),
          );
        }
      }
    }
    const dir = join(root, 'mixes');
    writeWav16k(join(dir, `${id}.wav`), mix);
    writeFileSync(
      join(dir, `${id}.truth.json`),
      JSON.stringify({ cases: { share, overlap }, inserts, truth }),
    );
    writeFileSync(
      join(dir, `${id}.words.json`),
      JSON.stringify(truth.map((w) => ({ startMs: w.startMs, endMs: w.endMs }))),
    );
    cases.push({ id, owner: `${o.m}.${o.ch}`, guest: `${guest.m}.${guest.ch}`, share, overlap });
  }
  writeFileSync(
    join(root, 'mixes', `manifest-${split}-${seed}.json`),
    JSON.stringify(cases, null, 1),
  );
  console.log(JSON.stringify({ built: cases.length }));
}

function mixscore(dir: string, rules: Record<string, number>): void {
  let detected = 0;
  let eligible = 0;
  let words = 0;
  let wrong = 0;
  let unc = 0;
  let youOwner = 0;
  let n = 0;
  const bucket: Record<string, { w: number; wrong: number }> = {};
  const short = {
    guest: { n: 0, correct: 0, wrong: 0, uncertain: 0 },
    owner: { n: 0, correct: 0, wrong: 0, uncertain: 0 },
  };
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.truth.json'))) {
    const id = f.replace('.truth.json', '');
    const t = JSON.parse(readFileSync(join(dir, f), 'utf8')) as {
      cases: { share: number };
      truth: TruthWord[];
    };
    const d = readDump(join(dir, `${id}.json`));
    const sc = scoreMix(t.truth, decideDump(d, rules));
    n++;
    if (sc.guestSpeechMs >= 20_000) {
      eligible++;
      if (sc.secondDetected) detected++;
    }
    words += sc.words;
    wrong += sc.wrong;
    unc += sc.uncertain;
    if (sc.youIsOwner) youOwner++;
    const b = (bucket[String(t.cases.share)] ??= { w: 0, wrong: 0 });
    b.w += sc.words;
    b.wrong += sc.wrong;
    for (const k of ['guest', 'owner'] as const) {
      for (const f2 of ['n', 'correct', 'wrong', 'uncertain'] as const)
        short[k][f2] += sc.short[k][f2];
    }
  }
  console.log(
    JSON.stringify({
      mixes: n,
      detectedOfEligible: `${detected}/${eligible}`,
      wordErrorRate: words ? +(wrong / words).toFixed(4) : null,
      uncertainRate: words ? +(unc / words).toFixed(4) : null,
      youIsOwner: `${youOwner}/${n}`,
      errorByShare: Object.fromEntries(
        Object.entries(bucket).map(([k, v]) => [k, +(v.wrong / v.w).toFixed(4)]),
      ),
      shortTurns: short,
    }),
  );
}

const [cmd, ...args] = process.argv.slice(2);
const rulesArg = (a: string | undefined): Record<string, number> =>
  a ? (JSON.parse(a) as Record<string, number>) : {};
if (cmd === 'dump') {
  const [inWav, outJson, s, d, wordsPath] = args;
  if (!inWav || !outJson)
    throw new Error('usage: dump <in.wav> <out.json> [startSec durSec [words]]');
  await dump(inWav, outJson, Number(s ?? 0), Number(d ?? 0), wordsPath);
} else if (cmd === 'single') {
  const [m, ch, s, d] = args;
  const spec = singleSpec(m!, Number(ch), Number(s), Number(d));
  await dump(
    ami(m!, Number(ch)),
    `${spec.stem}.json`,
    Number(s),
    Number(d),
    `${spec.stem}.words.json`,
  );
} else if (cmd === 'single-summary') {
  summarizeSingle(args[0]!, args[1] ?? 'all', rulesArg(args[2]));
} else if (cmd === 'mixbuild') {
  mixbuild(args[0]!, Number(args[1]), Number(args[2]));
} else if (cmd === 'mixdump') {
  const dir = process.env['SCRB_MIC_MIXDIR'] ?? join(root, 'mixes');
  await dump(
    join(dir, `${args[0]}.wav`),
    join(dir, `${args[0]}.json`),
    0,
    0,
    join(dir, `${args[0]}.words.json`),
  );
} else if (cmd === 'mixscore') {
  mixscore(args[0]!, rulesArg(args[1]));
} else if (cmd === 'check') {
  // check <meeting> <channel>: mean level inside annotated words of each letter, in dB over outside.
  const [m, ch] = args;
  const pcm = readPcm16(ami(m!, Number(ch)));
  const level = (ranges: { startMs: number; endMs: number }[]): number => {
    let sum = 0;
    let n = 0;
    for (const r of ranges) {
      for (let k = r.startMs * 16; k < Math.min(pcm.length, r.endMs * 16); k += 4) {
        sum += pcm[k]! * pcm[k]!;
        n++;
      }
    }
    return n ? 10 * Math.log10(sum / n + 1) : 0;
  };
  const out: Record<string, number> = {};
  for (const l of CHANNEL_LETTER) out[l] = +level(loadWords(annDir, m!, l)).toFixed(1);
  console.log(JSON.stringify({ meeting: m, channel: Number(ch), dB: out }));
} else if (cmd === 'rules') {
  console.log(JSON.stringify(MIC_RULES));
} else {
  throw new Error('usage: dump | single | single-summary | mixbuild | mixdump | mixscore | rules');
}
