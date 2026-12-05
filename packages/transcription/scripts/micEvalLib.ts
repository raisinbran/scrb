// Pure helpers for the mic-separation evaluation: AMI annotation words, dev/held-out split,
// two-voice mix planning and word-level scoring.  No audio, no sidecar, no owner data.
import { readFileSync } from 'node:fs';
import { MIC_UNSURE_ID, micShortTurns, type MicDecision, type MicWord } from '../src/index.js';

export const CHANNEL_LETTER = 'ABCD';

/** Annotation words (seconds to ms) of one AMI speaker, punctuation dropped. */
export function loadWords(annDir: string, meeting: string, letter: string): MicWord[] {
  const xml = readFileSync(`${annDir}/words/${meeting}.${letter}.words.xml`, 'latin1');
  const out: MicWord[] = [];
  for (const m of xml.matchAll(/<w [^>]*?starttime="([\d.]+)" endtime="([\d.]+)"([^>]*)>/g)) {
    if (m[3]!.includes('punc="true"')) continue;
    const startMs = Math.round(Number(m[1]) * 1000);
    const endMs = Math.round(Number(m[2]) * 1000);
    if (endMs > startMs) out.push({ startMs, endMs });
  }
  return out.sort((a, b) => a.startMs - b.startMs);
}

/** Split by meeting series (same four speakers), so dev and held-out share no speaker. */
export function splitOf(meeting: string): 'dev' | 'held' {
  const series = meeting.slice(0, 6);
  let h = 0;
  for (const ch of series) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 2 === 0 ? 'dev' : 'held';
}

/** Words inside [fromMs, toMs), shifted to start at 0. */
export function windowWords(words: readonly MicWord[], fromMs: number, toMs: number): MicWord[] {
  return words
    .filter((w) => w.startMs >= fromMs && w.endMs <= toMs)
    .map((w) => ({ startMs: w.startMs - fromMs, endMs: w.endMs - fromMs }));
}

/** Runs of words with gaps under `gapMs`: the turns of one speaker. */
export function turnsOf(
  words: readonly MicWord[],
  gapMs = 700,
): { startMs: number; endMs: number }[] {
  const out: { startMs: number; endMs: number }[] = [];
  for (const w of words) {
    const last = out.at(-1);
    if (last && w.startMs - last.endMs <= gapMs) last.endMs = w.endMs;
    else out.push({ startMs: w.startMs, endMs: w.endMs });
  }
  return out;
}

export interface TruthWord extends MicWord {
  /** 'owner' or 'guest'. */
  who: 'owner' | 'guest';
  /** True when both voices speak at once: scored as neither right nor wrong. */
  overlap: boolean;
}

export interface Insert {
  /** Guest turn in the guest source (ms). */
  srcStartMs: number;
  srcEndMs: number;
  /** Where it lands in the mix (ms). */
  atMs: number;
}

/** Mulberry32, so mix plans are repeatable. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Plan which guest turns replace stretches of the owner's window.  `share` is the guest's
 * target fraction of the window; `overlap` is the fraction of each insert that keeps the owner
 * audible underneath.
 */
export function planMix(
  windowMs: number,
  guestTurns: { startMs: number; endMs: number }[],
  share: number,
  overlap: number,
  rand: () => number,
): Insert[] {
  const usable = guestTurns.filter(
    (t) => t.endMs - t.startMs >= 1500 && t.endMs - t.startMs <= 20000,
  );
  const target = share * windowMs;
  const out: Insert[] = [];
  let used = 0;
  let tries = 0;
  while (used < target && tries++ < 400) {
    const t = usable[Math.floor(rand() * usable.length)]!;
    const len = t.endMs - t.startMs;
    const atMs = Math.floor(rand() * Math.max(1, windowMs - len));
    if (
      out.some(
        (o) => atMs < o.atMs + (o.srcEndMs - o.srcStartMs) + 2000 && o.atMs < atMs + len + 2000,
      )
    )
      continue;
    out.push({ srcStartMs: t.startMs, srcEndMs: t.endMs, atMs });
    used += len;
  }
  // Short interjections (0.4 to 1.5 s) of the guest, for test 6.
  const shorts = guestTurns.filter(
    (t) => t.endMs - t.startMs >= 400 && t.endMs - t.startMs <= 1500,
  );
  tries = 0;
  let added = 0;
  while (shorts.length > 0 && added < 12 && tries++ < 400) {
    const t = shorts[Math.floor(rand() * shorts.length)]!;
    const len = t.endMs - t.startMs;
    const atMs = Math.floor(rand() * Math.max(1, windowMs - len));
    if (
      out.some(
        (o) => atMs < o.atMs + (o.srcEndMs - o.srcStartMs) + 2000 && o.atMs < atMs + len + 2000,
      )
    )
      continue;
    out.push({ srcStartMs: t.startMs, srcEndMs: t.endMs, atMs });
    added++;
  }
  void overlap;
  return out.sort((a, b) => a.atMs - b.atMs);
}

/** Truth words of a planned mix. */
export function mixTruth(
  owner: readonly MicWord[],
  guest: readonly MicWord[],
  inserts: readonly Insert[],
  overlap: number,
): TruthWord[] {
  const out: TruthWord[] = [];
  const dead: [number, number][] = [];
  const ghost: [number, number][] = [];
  for (const ins of inserts) {
    const len = ins.srcEndMs - ins.srcStartMs;
    const ov = Math.round(len * overlap);
    // The owner is silenced for the non-overlapping part, at the head of the insert.
    dead.push([ins.atMs, ins.atMs + len - ov]);
    ghost.push([ins.atMs + len - ov, ins.atMs + len]);
  }
  for (const w of owner) {
    if (dead.some(([a, b]) => w.startMs < b && w.endMs > a)) continue;
    const overlap = ghost.some(([a, b]) => w.startMs < b && w.endMs > a);
    out.push({ ...w, who: 'owner', overlap });
  }
  for (const ins of inserts) {
    for (const w of guest) {
      if (w.startMs < ins.srcStartMs || w.endMs > ins.srcEndMs) continue;
      const startMs = w.startMs - ins.srcStartMs + ins.atMs;
      const endMs = w.endMs - ins.srcStartMs + ins.atMs;
      const ov = ghost.some(([a, b]) => startMs < b && endMs > a);
      out.push({ startMs, endMs, who: 'guest', overlap: ov });
    }
  }
  return out.sort((a, b) => a.startMs - b.startMs);
}

export interface MixScore {
  words: number;
  wrong: number;
  uncertain: number;
  secondDetected: boolean;
  /** Which voice id was called You, by dominance rule: true when it is the owner. */
  youIsOwner: boolean;
  guestSpeechMs: number;
  short: ShortTally;
}

export interface ShortTally {
  guest: { n: number; correct: number; wrong: number; uncertain: number };
  owner: { n: number; correct: number; wrong: number; uncertain: number };
}

const emptyShort = (): ShortTally => ({
  guest: { n: 0, correct: 0, wrong: 0, uncertain: 0 },
  owner: { n: 0, correct: 0, wrong: 0, uncertain: 0 },
});

/**
 * Score one mix.  `decision` null means no second voice: every word is You.  Words in overlap are
 * excluded.  Voices are mapped to speakers by overlap of speech time (best mapping), "You" is
 * scored as whichever speaker it was matched to, so a wrong "You" shows up as errors.
 */
export function scoreMix(truth: readonly TruthWord[], decision: MicDecision | null): MixScore {
  const words = truth.map((w) => ({ startMs: w.startMs, endMs: w.endMs }));
  const ids = decision?.ids ?? words.map(() => 'you');
  const ms = new Map<string, { owner: number; guest: number }>();
  truth.forEach((w, i) => {
    if (w.overlap) return;
    const e = ms.get(ids[i]!) ?? { owner: 0, guest: 0 };
    e[w.who] += w.endMs - w.startMs;
    ms.set(ids[i]!, e);
  });
  const youEntry = ms.get('you') ?? { owner: 0, guest: 0 };
  const youIsOwner = youEntry.owner >= youEntry.guest;
  const mapped = (id: string): 'owner' | 'guest' | null => {
    if (id === MIC_UNSURE_ID) return null;
    if (id === 'you') return youIsOwner ? 'owner' : 'guest';
    return youIsOwner ? 'guest' : 'owner';
  };
  let n = 0;
  let wrong = 0;
  let uncertain = 0;
  truth.forEach((w, i) => {
    if (w.overlap) return;
    n++;
    const m = mapped(ids[i]!);
    if (m === null) uncertain++;
    else if (m !== w.who) wrong++;
  });
  const short = emptyShort();
  for (const t of micShortTurns(words)) {
    const members = truth.slice(t.first, t.last + 1);
    if (members.some((w) => w.overlap) || new Set(members.map((w) => w.who)).size !== 1) continue;
    const who = members[0]!.who;
    const got = new Set(ids.slice(t.first, t.last + 1).map(mapped));
    const bucket = short[who];
    bucket.n++;
    if (got.size === 1 && got.has(null)) bucket.uncertain++;
    else if (got.size === 1 && got.has(who)) bucket.correct++;
    else bucket.wrong++;
  }
  const guestSpeechMs = truth
    .filter((w) => w.who === 'guest' && !w.overlap)
    .reduce((s, w) => s + w.endMs - w.startMs, 0);
  return {
    words: n,
    wrong,
    uncertain,
    secondDetected: decision !== null,
    youIsOwner,
    guestSpeechMs,
    short,
  };
}

export interface Tally {
  /** Words and speech milliseconds, never overlap words. */
  words: number;
  ms: number;
}

export interface FixedOwnerScore {
  /** Truth words scored (overlap excluded) and the ones with no label (ids shorter than truth). */
  scored: Tally;
  missing: Tally;
  owner: { total: Tally; you: Tally; voice: Tally; uncertain: Tally };
  guest: { total: Tally; you: Tally; voice: Tally; uncertain: Tally };
  /** True only when the owner's You time exceeds the guest's You time, and is above zero. */
  youIsOwner: boolean;
  /** Guest speech labelled as a non-You, non-uncertain voice (actual guest evidence), ms. */
  guestFoundMs: number;
  guestSpeechMs: number;
  short: { owner: ShortCounts; guest: ShortCounts; skippedMixed: number };
}

export interface ShortCounts {
  n: number;
  correct: number;
  wrong: number;
  uncertain: number;
}

const zero = (): Tally => ({ words: 0, ms: 0 });
const add = (t: Tally, ms: number): void => {
  t.words++;
  t.ms += ms;
};

/**
 * Fixed-identity scoring for an enrolled owner: the owner's words are right only when labelled
 * "you"; a guest's words are right only when labelled a non-You, non-uncertain voice.  Nothing is
 * mapped by dominance.  Uncertain and missing labels are counted on their own, overlap words are
 * excluded, and both word and time denominators are returned.
 */
export function scoreFixedOwner(
  truth: readonly TruthWord[],
  ids: readonly (string | undefined)[],
): FixedOwnerScore {
  const mk = () => ({ total: zero(), you: zero(), voice: zero(), uncertain: zero() });
  const out: FixedOwnerScore = {
    scored: zero(),
    missing: zero(),
    owner: mk(),
    guest: mk(),
    youIsOwner: false,
    guestFoundMs: 0,
    guestSpeechMs: 0,
    short: {
      owner: { n: 0, correct: 0, wrong: 0, uncertain: 0 },
      guest: { n: 0, correct: 0, wrong: 0, uncertain: 0 },
      skippedMixed: 0,
    },
  };
  const kind = (id: string): 'you' | 'uncertain' | 'voice' =>
    id === 'you' ? 'you' : id === MIC_UNSURE_ID ? 'uncertain' : 'voice';
  truth.forEach((w, i) => {
    if (w.overlap) return;
    const ms = w.endMs - w.startMs;
    const id = ids[i];
    if (id === undefined) {
      add(out.missing, ms);
      return;
    }
    add(out.scored, ms);
    const side = out[w.who];
    add(side.total, ms);
    add(side[kind(id)], ms);
  });
  out.youIsOwner = out.owner.you.ms > 0 && out.owner.you.ms > out.guest.you.ms;
  out.guestSpeechMs = out.guest.total.ms;
  out.guestFoundMs = out.guest.voice.ms;
  const words = truth.map((w) => ({ startMs: w.startMs, endMs: w.endMs }));
  for (const t of micShortTurns(words)) {
    const members = truth.slice(t.first, t.last + 1);
    const labels = ids.slice(t.first, t.last + 1);
    if (members.some((w) => w.overlap) || labels.some((l) => l === undefined)) continue;
    if (new Set(members.map((w) => w.who)).size !== 1) {
      out.short.skippedMixed++;
      continue;
    }
    const who = members[0]!.who;
    const kinds = labels.map((l) => kind(l!));
    const bucket = out.short[who];
    bucket.n++;
    if (who === 'owner') {
      if (kinds.some((k) => k === 'voice')) bucket.wrong++;
      else if (kinds.every((k) => k === 'you')) bucket.correct++;
      else bucket.uncertain++;
    } else if (kinds.some((k) => k === 'you')) bucket.wrong++;
    else if (kinds.every((k) => k === 'voice') && new Set(labels).size === 1) bucket.correct++;
    else bucket.uncertain++;
  }
  return out;
}
