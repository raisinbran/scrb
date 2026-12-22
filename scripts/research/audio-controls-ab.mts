// Audio controls A/B (public AMI audio + invented deterministic noise; never owner audio).
// Usage: npx tsx scripts/research/audio-controls-ab.mts <assets dir> <temp dir> <out.json> [C|A|B ...]
// Only test C (recognizer-only) runs here; A and B need the apm-filter binary (see the report).
// Windows are joined into one WAV per condition, transcribed once per arm, then split back by time.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeWav, parseWav } from '../noise-bleed-metrics.mjs';

// Options (defaults keep round 1 reproducible): --meetings a,b,c  --babble a,b,c  --arms current,vad-0.3
// --scored-counts (count window words exactly as score_ami_wer.py) --repeat (rerun current/clean, compare text)
const argv = process.argv.slice(2);
const opt = (name: string) => { const i = argv.indexOf(name); if (i < 0) return undefined; const [, v] = argv.splice(i, 2); return v; };
const flag = (name: string) => { const i = argv.indexOf(name); if (i < 0) return false; argv.splice(i, 1); return true; };
const optMeetings = opt('--meetings');
const optBabble = opt('--babble');
const optArms = opt('--arms');
const SCORED = flag('--scored-counts');
const REPEAT = flag('--repeat');
// --loud adds a Test B condition (+10 dB, limited at full scale) and every Test A/B row records clipped samples.
const LOUD = flag('--loud');
// Tests A (noise suppression) and B (gain control) need the apm-filter helper (built on Windows):
// --test A|B  --helper <scrb-apm-filter path>  --cli <whisper-cli path>  --small <small.en model>  --python <python>  --runs <n>
const TEST = opt('--test');
const optHelper = opt('--helper');
const optCli = opt('--cli');
const optSmall = opt('--small');
const PY = opt('--python') ?? PY;
const RUNS = Number(opt('--runs') ?? 1);
const [assets, tmp, outJson] = argv;
if (!assets || !tmp || !outJson) throw new Error('usage: <assets> <tmp> <out.json>');
mkdirSync(tmp, { recursive: true });
const HERE = dirname(fileURLToPath(import.meta.url));
const SCORER = join(HERE, '..', 'eval', 'score_ami_wer.py');
const ANN = join(assets, 'downloads/ami/ann');
const CLI = optCli ?? join(assets, 'upstream/whisper.cpp/build/bin/whisper-cli');
const MODEL = join(assets, 'models/whisper/ggml-large-v3-turbo-q5_0.bin');
const VAD = join(assets, 'models/whisper/ggml-silero-v6.2.0.bin');
const MEETINGS = optMeetings ? optMeetings.split(',') : ['ES2004a', 'IS1009a', 'TS3003a'];
/** Meetings whose windows make babble; for round 1 the test meetings themselves (other meeting than the window). */
const BABBLE = optBabble ? optBabble.split(',') : MEETINGS;
const RATE = 16_000;
const WIN = 30;
const GAP = 1; // seconds of digital silence between joined windows
const FILLERS = new Set(['um', 'uh', 'mm', 'hmm', 'mm-hmm', 'uh-huh', 'huh', 'ah', 'oh', 'er', 'erm']);

type Win = { meeting: string; speaker: string; start: number; end: number; words: number };

const norm = (t: string) =>
  t.toLowerCase().replace(/[-_]/g, ' ').replace(/[^a-z0-9' ]+/g, ' ').split(' ')
    .filter((w) => w.replace(/'/g, '') && !FILLERS.has(w));

function speakerWords(meeting: string): Map<string, { t: number; w: string }[]> {
  const out = new Map<string, { t: number; w: string }[]>();
  for (const sp of 'ABCDE') {
    const p = join(ANN, 'words', `${meeting}.${sp}.words.xml`);
    if (!existsSync(p)) continue;
    const arr: { t: number; w: string }[] = [];
    for (const m of readFileSync(p, 'latin1').matchAll(/<w [^>]*starttime="([\d.]+)"[^>]*>([^<]*)<\/w>/g))
      if (!m[0].includes('punc="true"')) arr.push({ t: Number(m[1]), w: m[2].replace(/&apos;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>') });
    out.set(sp, arr);
  }
  return out;
}

/** Non-overlapping 30 s windows, in time order, where one speaker has >=90% of words and >=60 words. */
/** Reference word count per speaker per window start, exactly as score_ami_wer.py's reference() counts them. */
function scoredCounts(meeting: string): Map<string, Map<number, number>> {
  const py = `import sys,json;sys.path.insert(0,${JSON.stringify(join(HERE, '..', 'eval'))});import score_ami_wer as s;a=sys.argv[1];m=sys.argv[2]
print(json.dumps({sp:{str(t):len(s.reference(a,m,sp,t,t+30)) for t in range(0,3600,30)} for sp in 'ABCDE'}))`;
  const j = JSON.parse(execFileSync(PY, ['-c', py, ANN, meeting], { encoding: 'utf8' }));
  return new Map(Object.entries(j).map(([sp, o]) => [sp, new Map(Object.entries(o as Record<string, number>).map(([t, n]) => [Number(t), n]))]));
}

function qualifying(meeting: string): Win[] {
  const sw = speakerWords(meeting);
  const sc = SCORED ? scoredCounts(meeting) : undefined;
  const res: Win[] = [];
  for (let s = 0; s + WIN <= 3600; s += WIN) {
    const counts = [...sw].map(([sp, a]) => [sp, sc ? sc.get(sp)!.get(s)! : a.filter((x) => x.t >= s && x.t < s + WIN).reduce((n, x) => n + norm(x.w).length, 0)] as const);
    const total = counts.reduce((n, [, c]) => n + c, 0);
    const [sp, c] = counts.reduce((a, b) => (b[1] > a[1] ? b : a));
    if (total && c >= 60 && c / total >= 0.9) res.push({ meeting, speaker: sp, start: s, end: s + WIN, words: c });
  }
  return res;
}

function pickWindows(): Win[] {
  // Time order per meeting up to a per-meeting share, then top up from the rest in time order to >=1000 words.
  const share = Math.ceil(1000 / MEETINGS.length);
  const picked: Win[] = [];
  const rest: Win[] = [];
  for (const m of MEETINGS) {
    let n = 0;
    for (const w of qualifying(m)) {
      if (n < share) { picked.push(w); n += w.words; } else rest.push(w);
    }
  }
  let total = picked.reduce((n, w) => n + w.words, 0);
  for (const w of rest) if (total < 1000) { picked.push(w); total += w.words; }
  return picked;
}

// --- audio ---
const wavCache = new Map<string, Float32Array>();
function loadMix(m: string): Float32Array {
  if (!wavCache.has(m)) {
    const { rate, samples } = parseWav(readFileSync(join(assets, `downloads/ami/${m}.Mix-Headset.wav`)));
    if (rate !== RATE) throw new Error(`${m}: expected 16 kHz, got ${rate}`);
    wavCache.set(m, samples);
  }
  return wavCache.get(m)!;
}
const slice = (m: string, s: number, e: number) => loadMix(m).slice(s * RATE, e * RATE);
const rms = (x: Float32Array) => Math.sqrt(x.reduce((a, v) => a + v * v, 0) / x.length) + 1e-12;
const db = (x: number) => 20 * Math.log10(x);
const gainDb = (x: Float32Array, d: number) => x.map((v) => v * 10 ** (d / 20));

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Pink noise (Paul Kellet filter) over seeded uniform white noise. */
function pink(n: number, seed: number): Float32Array {
  const r = rng(seed);
  const o = new Float32Array(n);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < n; i++) {
    const w = r() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.969 * b2 + w * 0.153852; b3 = 0.8665 * b3 + w * 0.3104856;
    b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
    o[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362; b6 = w * 0.115926;
  }
  return o;
}
const scaleTo = (x: Float32Array, targetRms: number) => gainDb(x, db(targetRms) - db(rms(x)));
const sum = (...xs: Float32Array[]) => xs[0].map((_, i) => xs.reduce((a, x) => a + x[i], 0));

/** Babble: three consecutive qualifying windows (other meeting) summed; `k` picks which three, deterministic. */
function babble(notMeeting: string, k: number, len: number): Float32Array {
  const pool = BABBLE.filter((m) => m !== notMeeting).flatMap(qualifying);
  const parts = [0, 1, 2].map((j) => {
    const w = pool[(k * 3 + j) % pool.length];
    const x = slice(w.meeting, w.start, w.end);
    return len <= x.length ? x.slice(0, len) : x;
  });
  return sum(...parts);
}

type Cond = { id: string; make: (w: Win, i: number, x: Float32Array) => Float32Array };
const withSnr = (noise: (w: Win, i: number, n: number) => Float32Array, snr: number): Cond['make'] => (w, i, x) => {
  const n = noise(w, i, x.length);
  return sum(x, scaleTo(n, rms(x) * 10 ** (-snr / 20)));
};
const CONDS: Cond[] = [
  { id: 'clean', make: (_w, _i, x) => x },
  { id: 'quiet-14dB', make: (_w, _i, x) => gainDb(x, -14) },
  { id: 'babble-5dB', make: withSnr((w, i, n) => babble(w.meeting, i, n), 5) },
];

function join30(parts: Float32Array[]): { x: Float32Array; offs: number[] } {
  const gap = GAP * RATE;
  const total = parts.reduce((n, p) => n + p.length + gap, 0);
  const x = new Float32Array(total);
  const offs: number[] = [];
  let at = 0;
  for (const p of parts) { offs.push(at / RATE); x.set(p, at); at += p.length + gap; }
  return { x, offs };
}

/** Silence 20 ms frames whose RMS is below `dbfs`. */
function energyGate(x: Float32Array, dbfs: number): Float32Array {
  const y = x.slice();
  const f = RATE / 50;
  for (let s = 0; s < y.length; s += f) {
    const e = Math.min(s + f, y.length);
    if (db(rms(y.subarray(s, e))) < dbfs) y.fill(0, s, e);
  }
  return y;
}

// --- recognizer ---
type Arm = { id: string; vad: boolean; threshold?: number; gate?: number };
const ALL_ARMS: Arm[] = [
  { id: 'current', vad: true },
  { id: 'vad-0.3', vad: true, threshold: 0.3 },
  { id: 'vad-0.7', vad: true, threshold: 0.7 },
  { id: 'vad-off', vad: false },
  { id: 'gate-55', vad: true, gate: -55 },
  { id: 'gate-45', vad: true, gate: -45 },
];

const ARMS = optArms ? ALL_ARMS.filter((a) => optArms.split(',').includes(a.id)) : ALL_ARMS;

function transcribe(wav: string, arm: Arm, tag = '', model = MODEL): { words: { t: number; w: string }[]; secs: number } {
  const base = wav.replace(/\.wav$/, `.${arm.id}${tag}`);
  const t0 = Date.now();
  if (!existsSync(`${base}.json`)) {
    const args = ['-m', model, '-f', wav, '-t', '4', '-l', 'en', '-mc', '0', '-ml', '1', '-sow', '-ojf', '-of', base, '-np', '-pp'];
    if (arm.vad) args.push('--vad', '--vad-model', VAD);
    if (arm.threshold !== undefined) args.push('--vad-threshold', String(arm.threshold));
    const r = spawnSync(CLI, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    if (r.status !== 0) throw new Error(`whisper failed (${arm.id}): ${r.stderr?.toString().slice(-300)}`);
  }
  const j = JSON.parse(readFileSync(`${base}.json`, 'utf8'));
  const words: { t: number; w: string }[] = [];
  for (const e of j.transcription ?? []) {
    const text = String(e.text ?? '').trim();
    if (!text || /^[[(].*[\])]$/.test(text)) continue;
    for (const w of norm(text)) words.push({ t: (e.offsets?.from ?? 0) / 1000, w });
  }
  return { words, secs: (Date.now() - t0) / 1000 };
}

function score(w: Win, hyp: string[], file: string): { refWords: number; errors: number } {
  writeFileSync(file, hyp.join(' '));
  const out = execFileSync(PY, ['-I', SCORER, '--speaker', w.speaker, '--from', String(w.start), '--to', String(w.end), ANN, w.meeting, file], { encoding: 'utf8' });
  const r = JSON.parse(out.trim().split('\n')[0]);
  return { refWords: r.ref_words, errors: Math.round(r.wer * r.ref_words) };
}

function writeWav(path: string, x: Float32Array) { writeFileSync(path, encodeWav(x, RATE)); }
/** 16-bit samples at or within 1 LSB of full scale (|s| >= 32766) in a mono PCM WAV, as the recognizer reads it. */
function clippedSamples(path: string): number {
  const b = readFileSync(path);
  let at = 12;
  while (at + 8 <= b.length && b.toString('ascii', at, at + 4) !== 'data') at += 8 + b.readUInt32LE(at + 4);
  const end = Math.min(at + 8 + b.readUInt32LE(at + 4), b.length);
  let n = 0;
  for (let o = at + 8; o + 2 <= end; o += 2) if (Math.abs(b.readInt16LE(o)) >= 32766) n++;
  return n;
}

const wins = pickWindows();
if (SCORED) {
  // Prove the selection counts equal the scorer's own ref_words for the first 3 windows.
  const dummy = join(tmp, 'dummy.txt');
  writeFileSync(dummy, 'x');
  for (const w of wins.slice(0, 3)) {
    const r = JSON.parse(execFileSync(PY, ['-I', SCORER, '--speaker', w.speaker, '--from', String(w.start), '--to', String(w.end), ANN, w.meeting, dummy], { encoding: 'utf8' }).trim().split('\n')[0]);
    if (r.ref_words !== w.words) throw new Error(`count mismatch ${w.meeting} ${w.start}: ${r.ref_words} vs ${w.words}`);
  }
  console.log('scored-count check OK for 3 windows');
}

if (TEST) {
  if (!optHelper) throw new Error('--helper is required with --test');
  const MODELS = [{ id: 'large', path: MODEL }, ...(optSmall ? [{ id: 'small', path: optSmall }] : [])];
  type F = { id: string; ns?: string; agc?: boolean };
  const A_CONDS: Cond[] = [
    { id: 'clean', make: (_w, _i, x) => x },
    ...[10, 5].map((snr) => ({ id: `pink-${snr}dB`, make: withSnr((_w, i, n) => pink(n, 1234 + i), snr) })),
    ...[10, 5].map((snr) => ({ id: `babble-${snr}dB`, make: withSnr((w, i, n) => babble(w.meeting, i, n), snr) })),
  ];
  const B_CONDS: Cond[] = [
    { id: 'normal', make: (_w, _i, x) => x },
    { id: 'quiet-14dB', make: (_w, _i, x) => gainDb(x, -14) },
    { id: 'veryquiet-28dB', make: (_w, _i, x) => gainDb(x, -28) },
    ...(LOUD ? [{ id: 'loud+10dB', make: (_w: Win, _i: number, x: Float32Array) => gainDb(x, 10).map((v) => Math.max(-1, Math.min(1, v))) }] : []),
  ];
  const A_ARMS: F[] = [{ id: 'off' }, { id: 'ns-standard', ns: 'moderate' }, { id: 'ns-strong', ns: 'high' }];
  const B_ARMS: F[] = [{ id: 'off' }, { id: 'agc-on', ns: 'off', agc: true }];
  const conds = TEST === 'A' ? A_CONDS : B_CONDS;
  const farms = TEST === 'A' ? A_ARMS : B_ARMS;
  const rows: unknown[] = [];
  const repeats: unknown[] = [];
  let secsAll = 0;
  for (const c of conds) {
    const parts = wins.map((w, i) => c.make(w, i, slice(w.meeting, w.start, w.end)));
    const { x, offs } = join30(parts);
    const base = join(tmp, `${TEST}.${c.id}.off.wav`);
    writeWav(base, x);
    const silent = join(tmp, `${TEST}.${c.id}.ref.wav`);
    writeWav(silent, new Float32Array(x.length));
    for (const fa of farms) {
      let wav = base;
      if (fa.ns) {
        wav = join(tmp, `${TEST}.${c.id}.${fa.id}.wav`);
        const r = spawnSync(optHelper, ['--mic', base, '--ref', silent, '--out', wav, '--ns', fa.ns, '--aec', 'off', '--agc', fa.agc ? 'on' : 'off'], { stdio: ['ignore', 'ignore', 'pipe'] });
        if (r.status !== 0) throw new Error(`helper failed (${fa.id}/${c.id}): ${r.stderr?.toString().slice(-300)}`);
      }
      const clipped = LOUD ? clippedSamples(wav) : undefined;
      for (const m of MODELS) {
        for (let run = 0; run < RUNS; run++) {
          const arm: Arm = { id: fa.id, vad: true };
          const tag = `.${m.id}${run ? `.r${run}` : ''}`;
          const { words, secs } = transcribe(wav, arm, tag, m.path);
          secsAll += secs;
          let errors = 0, ref = 0;
          wins.forEach((w, i) => {
            const s = score(w, words.filter((h) => h.t >= offs[i] && h.t < offs[i] + WIN + GAP).map((h) => h.w), join(tmp, 'hyp.txt'));
            errors += s.errors; ref += s.refWords;
          });
          rows.push({ test: TEST, condition: c.id, arm: fa.id, model: m.id, run, errors, refWords: ref, wer: +(100 * errors / ref).toFixed(1), secs, clipped });
          console.log(TEST, c.id, fa.id, m.id, run, errors, ref, (100 * errors / ref).toFixed(1), Math.round(secs), 'clipped', clipped);
          if (REPEAT && (TEST === 'A' ? c.id === 'clean' : c.id === 'normal') && fa.id === 'off' && m.id === 'large' && run === 0) {
            const again = transcribe(wav, arm, `${tag}.rep`, m.path);
            const same = JSON.stringify(again.words.map((h) => h.w)) === JSON.stringify(words.map((h) => h.w));
            let e2 = 0;
            wins.forEach((w, i) => { e2 += score(w, again.words.filter((h) => h.t >= offs[i] && h.t < offs[i] + WIN + GAP).map((h) => h.w), join(tmp, 'hyp.txt')).errors; });
            repeats.push({ identicalWords: same, errorsFirst: errors, errorsSecond: e2 });
            console.log('repeat', same, errors, e2);
          }
        }
      }
    }
    writeFileSync(outJson, JSON.stringify({ windows: wins, rows, repeats, runSeconds: Math.round(secsAll) }, null, 1));
  }
  process.exit(0);
}
const results: Record<string, unknown> = { windows: wins, rows: [], falseTriggers: [], runSeconds: 0 };
let runSecs = 0;

for (const c of CONDS) {
  const parts = wins.map((w, i) => c.make(w, i, slice(w.meeting, w.start, w.end)));
  const { x, offs } = join30(parts);
  for (const arm of ARMS) {
    const wav = join(tmp, `${c.id}.${arm.id}.wav`);
    writeWav(wav, arm.gate === undefined ? x : energyGate(x, arm.gate));
    const { words, secs } = transcribe(wav, arm);
    runSecs += secs;
    let errors = 0, ref = 0;
    wins.forEach((w, i) => {
      const hyp = words.filter((h) => h.t >= offs[i] && h.t < offs[i] + WIN + GAP).map((h) => h.w);
      const s = score(w, hyp, join(tmp, 'hyp.txt'));
      errors += s.errors; ref += s.refWords;
    });
    if (REPEAT && c.id === 'clean' && arm.id === 'current') {
      const again = transcribe(wav, arm, '.rep');
      const same = JSON.stringify(again.words.map((h) => h.w)) === JSON.stringify(words.map((h) => h.w));
      let e2 = 0;
      wins.forEach((w, i) => { e2 += score(w, again.words.filter((h) => h.t >= offs[i] && h.t < offs[i] + WIN + GAP).map((h) => h.w), join(tmp, 'hyp.txt')).errors; });
      (results as Record<string, unknown>).repeatCheck = { identicalWords: same, errorsFirst: errors, errorsSecond: e2 };
      console.log('repeat', same, errors, e2);
    }
    (results.rows as unknown[]).push({ condition: c.id, arm: arm.id, errors, refWords: ref, wer: +(100 * errors / ref).toFixed(1), secs });
    console.log(c.id, arm.id, errors, ref, (100 * errors / ref).toFixed(1));
  }
}

// Noise only: 3 minutes with nobody speaking in the window; words output = false triggers.
const speechRms = wins.reduce((a, w) => a + rms(slice(w.meeting, w.start, w.end)), 0) / wins.length;
const noiseLevel = speechRms * 10 ** (-5 / 20); // same level as the 5 dB babble condition
const N = 180 * RATE;
const noiseOnly: Record<string, Float32Array> = {
  'pink-only': scaleTo(pink(N, 1234), noiseLevel),
  'babble-only': (() => {
    const ws = BABBLE.flatMap(qualifying);
    const stream = (o: number) => { const a: Float32Array[] = []; for (let j = 0; j < 6; j++) { const w = ws[(o + j) % ws.length]; a.push(slice(w.meeting, w.start, w.end)); } const out = new Float32Array(N); a.forEach((p, j) => out.set(p.subarray(0, Math.min(p.length, N - j * WIN * RATE)), j * WIN * RATE)); return out; };
    return scaleTo(sum(stream(0), stream(7), stream(14)), noiseLevel);
  })(),
};
for (const [id, x] of Object.entries(noiseOnly)) {
  for (const arm of ARMS) {
    const wav = join(tmp, `${id}.${arm.id}.wav`);
    writeWav(wav, arm.gate === undefined ? x : energyGate(x, arm.gate));
    const { words, secs } = transcribe(wav, arm);
    runSecs += secs;
    (results.falseTriggers as unknown[]).push({ condition: id, arm: arm.id, words: words.length });
    console.log(id, arm.id, words.length);
  }
}
results.runSeconds = Math.round(runSecs);
writeFileSync(outJson, JSON.stringify(results, null, 1));
