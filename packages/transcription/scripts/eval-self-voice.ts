// Offline evaluation of the enrolled owner voice (docs/plans/mic-self-voice-20261129.md, section 6).
// Numbers only; AMI public data only; everything lives outside git under SCRB_SELF_EVAL
// (default D:/scrb-mic-slice4).  Slices are fetched by that folder's fetch.py:
//   <meeting>.Headset-<ch>.<start>-<end>.wav, meeting a = enrolment window, b and c = test windows.
//   enroll <meetingA> <ch> <speechSec>         one enrolment vector from the enrolment window
//   single <meeting> <ch> <piece>               sidecar run on one 5-minute single-speaker piece
//   self-single <dir> <split> <speechSec> [rules]   owner present: share of words that stay You
//   self-absent <dir> <split> <speechSec> [rules]   owner absent: words wrongly labelled You
//   mixbuild <split> <count> <seed> <newDir>             two-voice mixes with the owner's own enrolment series
//   mixdump <id>                                sidecar run on one mix
//   mixscore <dir> <split> <speechSec> [rules]
//   mixmanifest <dir> <split> <seed>           one-time manifest for an existing mix directory          tests 2, 4 and 6 numbers
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SherpaWorker, decideMicSpeakers, unit, type MicWord } from '../src/index.js';
import {
  annDir,
  assets,
  dump,
  models,
  readDump,
  readPcm16,
  threads,
  tools,
  writeWav16k,
  type Dump,
} from './micEvalCore.js';
import {
  CHANNEL_LETTER,
  loadWords,
  mixTruth,
  planMix,
  rng,
  scoreFixedOwner,
  splitOf,
  turnsOf,
  windowWords,
  type Insert,
  type TruthWord,
} from './micEvalLib.js';

void assets;
void threads;
const base = process.env['SCRB_SELF_EVAL'] ?? 'D:/scrb-mic-slice4';
const slices = join(base, 'ami-slices');
const manifest = JSON.parse(readFileSync(join(base, 'slice-manifest.json'), 'utf8')) as {
  split: string;
  meeting: string;
  ch: number;
  start: number;
  end: number;
}[];
const sliceOf = (meeting: string, ch: number) => {
  const m = manifest.find((x) => x.meeting === meeting && x.ch === ch);
  if (!m) throw new Error(`no slice for ${meeting} ch ${ch}`);
  return { ...m, path: join(slices, `${meeting}.Headset-${ch}.${m.start}-${m.end}.wav`) };
};
const rulesArg = (a: string | undefined): Record<string, number> =>
  a ? (JSON.parse(a) as Record<string, number>) : {};
const seriesOf = (meeting: string): string => meeting.slice(0, 6);

const enrolManifest = JSON.parse(readFileSync(join(base, 'enrol-manifest.json'), 'utf8')) as {
  series: string;
  ch: number;
  start: number;
  end: number;
  speech: number;
}[];

/** Enrolment: speech turns of 1.5 s or more from the speaker's best 5 minutes of meeting a, up to `speechSec` of it. */
async function enroll(meetingA: string, ch: number, speechSec: number): Promise<void> {
  const e = enrolManifest.find((x) => x.series === seriesOf(meetingA) && x.ch === ch);
  if (!e || e.speech < 30) {
    console.log(
      JSON.stringify({
        enrolled: `${meetingA}.${ch}`,
        skipped: 'under 30 s of speech in meeting a',
      }),
    );
    return;
  }
  const path = join(base, 'enrol-slices', `${meetingA}.Headset-${ch}.${e.start}-${e.end}.wav`);
  const words = windowWords(
    loadWords(annDir, meetingA, CHANNEL_LETTER[ch]!),
    e.start * 1000,
    e.end * 1000,
  );
  const turns = turnsOf(words).filter((t) => t.endMs - t.startMs >= 1500);
  const spans: { start: number; end: number }[] = [];
  let got = 0;
  for (const t of turns) {
    if (got >= speechSec * 1000) break;
    const startMs = t.startMs + 500;
    const endMs = Math.min(t.endMs, startMs + (speechSec * 1000 - got));
    if (endMs - startMs < 1500) continue;
    spans.push({ start: startMs / 1000, end: endMs / 1000 });
    got += endMs - startMs;
  }
  const w = await SherpaWorker.start(tools, models, 2);
  const vectors = await w.embedSpans(path, spans);
  await w.close();
  const sum: number[] = [];
  let used = 0;
  spans.forEach((sp, i) => {
    const v = vectors[i];
    if (!v) return;
    const wgt = sp.end - sp.start;
    used += wgt;
    v.forEach((x, k) => (sum[k] = (sum[k] ?? 0) + x * wgt));
  });
  if (used < 30) {
    console.log(
      JSON.stringify({
        enrolled: `${meetingA}.${ch}`,
        skipped: `only ${used.toFixed(1)} s embedded`,
      }),
    );
    return;
  }
  const out = join(base, 'enroll', `${meetingA}.${ch}.${speechSec}.json`);
  mkdirSync(join(base, 'enroll'), { recursive: true });
  writeFileSync(out, JSON.stringify({ vector: unit(sum), speechSec: used }));
  console.log(
    JSON.stringify({ enrolled: `${meetingA}.${ch}`, wantSec: speechSec, gotSec: +used.toFixed(1) }),
  );
}

const enrolOf = (series: string, ch: number, speechSec: number): number[] =>
  (
    JSON.parse(
      readFileSync(join(base, 'enroll', `${series}a.${ch}.${speechSec}.json`), 'utf8'),
    ) as { vector: number[] }
  ).vector;

async function single(meeting: string, ch: number, piece: number): Promise<void> {
  const s = sliceOf(meeting, ch);
  const startAbs = s.start + piece * 300;
  const words = windowWords(
    loadWords(annDir, meeting, CHANNEL_LETTER[ch]!),
    startAbs * 1000,
    (startAbs + 300) * 1000,
  );
  const stem = join(base, 'single', `${meeting}.${ch}.${piece}`);
  mkdirSync(join(base, 'single'), { recursive: true });
  writeFileSync(`${stem}.words.json`, JSON.stringify(words));
  await dump(s.path, `${stem}.json`, piece * 300, 300, `${stem}.words.json`);
}

function labelShare(d: Dump, selfVoice: number[], rules: Record<string, number>) {
  const dec = decideMicSpeakers({
    raw: d.raw,
    embedded: d.embedded,
    words: d.words,
    shortTurnVectors: d.shortVectors,
    meetingSpeakerCount: 0,
    selfVoice,
    rules,
  });
  const ids = dec?.ids ?? d.words.map(() => 'you');
  const total = d.words.reduce((s, w) => s + w.endMs - w.startMs, 0);
  const ms = (pred: (id: string) => boolean) =>
    d.words.reduce((s, w, i) => s + (pred(ids[i]!) ? w.endMs - w.startMs : 0), 0);
  return {
    youShare: ms((id) => id === 'you') / total,
    extraShare: ms((id) => id.startsWith('mic-') && id !== 'mic-unsure') / total,
    unsureShare: ms((id) => id === 'mic-unsure') / total,
  };
}

function selfSingle(
  dir: string,
  split: string,
  speechSec: number,
  rules: Record<string, number>,
  absent: boolean,
) {
  const files = readdirSync(dir).filter((f) => f.endsWith('.json') && !f.endsWith('.words.json'));
  const splitMeetings = new Set(manifest.filter((m) => m.split === split).map((m) => m.meeting));
  const pieces = files.filter((f) => splitMeetings.has(f.split('.')[0]!));
  const chans = [0, 1, 2, 3];
  const rows: { you: number; extra: number }[] = [];
  const low: string[] = [];
  for (const f of pieces) {
    const [meeting, chStr] = f.split('.') as [string, string];
    const ch = Number(chStr);
    const ownerCh = absent ? chans[(ch + 1) % 4]! : ch;
    const ownerFile = join(base, 'enroll', `${seriesOf(meeting)}a.${ownerCh}.${speechSec}.json`);
    if (!existsSync(ownerFile)) continue;
    const d = readDump(join(dir, f));
    const r = labelShare(d, enrolOf(seriesOf(meeting), ownerCh, speechSec), rules);
    rows.push({ you: r.youShare, extra: r.extraShare });
    if (!absent && r.youShare < 0.9) low.push(`${f}:${r.youShare.toFixed(2)}`);
    if (absent && r.youShare > 0) low.push(`${f}:${r.youShare.toFixed(2)}`);
  }
  const n = rows.length;
  const mean = (k: 'you' | 'extra') => rows.reduce((s, r) => s + r[k], 0) / Math.max(1, n);
  console.log(
    JSON.stringify({
      mode: absent ? 'owner-absent' : 'owner-present',
      pieces: n,
      meanYouShare: +mean('you').toFixed(4),
      piecesWithAnyYou: rows.filter((r) => r.you > 0).length,
      piecesYouAtLeast0_95: rows.filter((r) => r.you >= 0.95).length,
      falseSplits: rows.filter((r) => r.extra > 0).length,
      maxExtraShare: +Math.max(0, ...rows.map((r) => r.extra)).toFixed(3),
      low,
    }),
  );
}

const sha = (path: string): string => createHash('sha256').update(readFileSync(path)).digest('hex');

/** Immutable manifest of one mix directory: split, seed and a hash of every truth file. */
function writeMixManifest(dir: string, split: string, seed: number): void {
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.truth.json'))
    .sort();
  const entries = files.map((f) => {
    const id = f.replace('.truth.json', '');
    const t = JSON.parse(readFileSync(join(dir, f), 'utf8')) as { cases: { series: string } };
    return {
      id,
      series: t.cases.series,
      split: splitOf(`${t.cases.series}a`),
      truthSha: sha(join(dir, f)),
    };
  });
  if (entries.some((e) => e.split !== split)) throw new Error(`mix outside the ${split} split`);
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ split, seed, entries }, null, 1), {
    flag: 'wx',
  });
  console.log(JSON.stringify({ manifest: entries.length }));
}

/** Throws unless every truth file is listed in the manifest with a matching hash. */
function verifyMixManifest(dir: string, split: string): void {
  const m = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as {
    split: string;
    entries: { id: string; split: string; truthSha: string }[];
  };
  if (m.split !== split) throw new Error(`manifest split ${m.split} is not ${split}`);
  const listed = new Map(m.entries.map((e) => [e.id, e]));
  const files = readdirSync(dir).filter((f) => f.endsWith('.truth.json'));
  if (files.length !== listed.size) throw new Error('truth files and manifest differ in count');
  for (const f of files) {
    const e = listed.get(f.replace('.truth.json', ''));
    if (!e || e.split !== split || e.truthSha !== sha(join(dir, f)))
      throw new Error(`manifest mismatch for ${f}`);
  }
}

function mixbuild(split: string, count: number, seed: number, outDir: string): void {
  if (existsSync(outDir) && readdirSync(outDir).length > 0)
    throw new Error(`refusing to write into a non-empty directory: ${outDir}`);
  mkdirSync(outDir, { recursive: true });
  const rand = rng(seed);
  const own = manifest.filter(
    (m) =>
      m.split === split &&
      m.meeting.endsWith('b') &&
      existsSync(sliceOf(m.meeting, m.ch).path) &&
      existsSync(join(base, 'enroll', `${seriesOf(m.meeting)}a.${m.ch}.45.json`)),
  );
  const guestSrc = manifest.filter(
    (m) =>
      m.split === split && m.meeting.endsWith('c') && existsSync(sliceOf(m.meeting, m.ch).path),
  );
  const shares = [0.1, 0.25, 0.5, 0.6, 0.8];
  const windowMs = 300_000;
  const dir = outDir;
  const cases: unknown[] = [];
  for (let i = 0; i < count; i++) {
    const o = own[Math.floor(rand() * own.length)]!;
    const pool = guestSrc.filter((g) => seriesOf(g.meeting) !== seriesOf(o.meeting));
    const g = pool[Math.floor(rand() * pool.length)]!;
    const share = shares[i % shares.length]!;
    const overlap = i % 2 === 0 ? 0 : 0.1;
    const id = `mix${String(i).padStart(2, '0')}-${o.meeting}.${o.ch}-${g.meeting}.${g.ch}-s${share}-o${overlap}`;
    const ownerS = readPcm16(sliceOf(o.meeting, o.ch).path);
    const guestS = readPcm16(sliceOf(g.meeting, g.ch).path);
    const ownerAll = windowWords(
      loadWords(annDir, o.meeting, CHANNEL_LETTER[o.ch]!),
      o.start * 1000,
      o.end * 1000,
    );
    const guestAll = windowWords(
      loadWords(annDir, g.meeting, CHANNEL_LETTER[g.ch]!),
      g.start * 1000,
      g.end * 1000,
    );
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
        if (j < mix.length)
          mix[j] = Math.max(
            -32768,
            Math.min(32767, mix[j]! + (guestS[ins.srcStartMs * 16 + k] ?? 0)),
          );
      }
    }
    writeWav16k(join(dir, `${id}.wav`), mix);
    writeFileSync(
      join(dir, `${id}.truth.json`),
      JSON.stringify({
        cases: { share, overlap, series: seriesOf(o.meeting), ch: o.ch },
        inserts,
        truth,
      }),
      { flag: 'wx' },
    );
    writeFileSync(
      join(dir, `${id}.words.json`),
      JSON.stringify(truth.map((w): MicWord => ({ startMs: w.startMs, endMs: w.endMs }))),
      { flag: 'wx' },
    );
    cases.push({ id, share, overlap });
  }
  console.log(JSON.stringify({ built: cases.length }));
  writeMixManifest(dir, split, seed);
}

function mixscore(
  dir: string,
  split: string,
  speechSec: number,
  rules: Record<string, number>,
): void {
  verifyMixManifest(dir, split);
  type Side = Record<'total' | 'you' | 'voice' | 'uncertain', Record<'w' | 'ms', number>>;
  const mk = (): Side => ({
    total: { w: 0, ms: 0 },
    you: { w: 0, ms: 0 },
    voice: { w: 0, ms: 0 },
    uncertain: { w: 0, ms: 0 },
  });
  const owner = mk();
  const guest = mk();
  let mixes = 0;
  let youIsOwner = 0;
  let missing = 0;
  let eligible = 0;
  let found = 0;
  const short = {
    owner: { n: 0, correct: 0, wrong: 0, uncertain: 0 },
    guest: { n: 0, correct: 0, wrong: 0, uncertain: 0 },
    skippedMixed: 0,
  };
  const byShare: Record<string, { gw: number; gyw: number; gm: number; gym: number }> = {};
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.truth.json'))) {
    const id = f.replace('.truth.json', '');
    const t = JSON.parse(readFileSync(join(dir, f), 'utf8')) as {
      cases: { share: number; series: string; ch: number };
      truth: TruthWord[];
    };
    const d = readDump(join(dir, `${id}.json`));
    const dec = decideMicSpeakers({
      raw: d.raw,
      embedded: d.embedded,
      words: d.words,
      shortTurnVectors: d.shortVectors,
      meetingSpeakerCount: 0,
      selfVoice: enrolOf(t.cases.series, t.cases.ch, speechSec),
      rules,
    });
    // No second voice found: every word is You (the app's own behaviour).
    const sc = scoreFixedOwner(t.truth, dec?.ids ?? t.truth.map(() => 'you'));
    mixes++;
    if (sc.youIsOwner) youIsOwner++;
    missing += sc.missing.words;
    for (const [acc, src] of [
      [owner, sc.owner],
      [guest, sc.guest],
    ] as const)
      for (const k of ['total', 'you', 'voice', 'uncertain'] as const) {
        acc[k].w += src[k].words;
        acc[k].ms += src[k].ms;
      }
    // Detection needs guest evidence: a guest voice label on guest speech.
    if (sc.guestSpeechMs >= 20_000) {
      eligible++;
      if (sc.guestFoundMs > 0) found++;
    }
    for (const k of ['guest', 'owner'] as const)
      for (const f2 of ['n', 'correct', 'wrong', 'uncertain'] as const)
        short[k][f2] += sc.short[k][f2];
    short.skippedMixed += sc.short.skippedMixed;
    const b = (byShare[String(t.cases.share)] ??= { gw: 0, gyw: 0, gm: 0, gym: 0 });
    b.gw += sc.guest.total.words;
    b.gyw += sc.guest.you.words;
    b.gm += sc.guest.total.ms;
    b.gym += sc.guest.you.ms;
  }
  const r = (a: number, b: number) => +(a / Math.max(1, b)).toFixed(4);
  const frac = (n: Side, k: 'you' | 'voice' | 'uncertain') => ({
    words: r(n[k].w, n.total.w),
    time: r(n[k].ms, n.total.ms),
  });
  const scoredW = owner.total.w + guest.total.w;
  const scoredMs = owner.total.ms + guest.total.ms;
  console.log(
    JSON.stringify({
      mixes,
      ownerIsYou: `${youIsOwner}/${mixes}`,
      missingWords: missing,
      scoredWords: scoredW,
      // Wrong is firmly the other side; uncertain and missing are counted on their own.
      wrong: {
        words: r(owner.voice.w + guest.you.w, scoredW),
        time: r(owner.voice.ms + guest.you.ms, scoredMs),
      },
      uncertain: {
        words: r(owner.uncertain.w + guest.uncertain.w, scoredW),
        time: r(owner.uncertain.ms + guest.uncertain.ms, scoredMs),
      },
      ownerAsYou: frac(owner, 'you'),
      ownerAsVoice: frac(owner, 'voice'),
      ownerUncertain: frac(owner, 'uncertain'),
      guestAsYou: frac(guest, 'you'),
      guestAsVoice: frac(guest, 'voice'),
      guestUncertain: frac(guest, 'uncertain'),
      guestFoundOfEligible: `${found}/${eligible}`,
      guestAsYouByShare: Object.fromEntries(
        Object.entries(byShare).map(([k, v]) => [
          k,
          { words: r(v.gyw, v.gw), time: r(v.gym, v.gm) },
        ]),
      ),
      shortTurns: short,
    }),
  );
}

const [cmd, ...args] = process.argv.slice(2);
if (cmd === 'enroll') await enroll(args[0]!, Number(args[1]), Number(args[2]));
else if (cmd === 'single') await single(args[0]!, Number(args[1]), Number(args[2]));
else if (cmd === 'self-single')
  selfSingle(args[0]!, args[1]!, Number(args[2]), rulesArg(args[3]), false);
else if (cmd === 'self-absent')
  selfSingle(args[0]!, args[1]!, Number(args[2]), rulesArg(args[3]), true);
else if (cmd === 'mixbuild') mixbuild(args[0]!, Number(args[1]), Number(args[2]), args[3]!);
else if (cmd === 'mixmanifest') writeMixManifest(args[0]!, args[1]!, Number(args[2]));
else if (cmd === 'mixdump') {
  const dir = join(base, 'mixes');
  await dump(
    join(dir, `${args[0]}.wav`),
    join(dir, `${args[0]}.json`),
    0,
    0,
    join(dir, `${args[0]}.words.json`),
  );
} else if (cmd === 'mixscore') mixscore(args[0]!, args[1]!, Number(args[2]), rulesArg(args[3]));
else
  throw new Error(
    'usage: enroll | single | self-single | self-absent | mixbuild | mixdump | mixscore',
  );
