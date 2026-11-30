import { FRAME_MS } from './echoEnvelope.js';

/**
 * Echo detector (docs/plans/windows-mic-echo-aec-detector-20261130.md, slice 1).  Given loudness
 * envelopes of the mic track before and after an echo canceller ran on a scratch copy, a recognised
 * mic word whose loudness fell by at least ECHO_REMOVED_DB was mostly the meeting audio coming
 * back through the speakers.  The canceller's output is never transcribed; it only measures.
 */

/** Starting value; the plan sets the real one from the evaluation (slice 3). */
export const ECHO_REMOVED_DB = 10;
/** Whisper word times are often 100 to 300 ms off, so each word is measured with this much context. */
const PAD_MS = 150;
const MIN_SPAN_MS = 50;
/** A word must be this far above the recording's quiet level, or its dB change means nothing. */
const MIN_ABOVE_FLOOR_DB = 6;
const FLOOR_QUANTILE = 0.1;
/** Candidates join a chain when at most this long separates them. */
const CHAIN_GAP_MS = 700;
/** A chain of candidates alone needs this many words ... */
const MIN_CHAIN = 3;
/** ... or this many when one of them is also text-matched echo. */
const MIN_CHAIN_WITH_TEXT = 2;

interface TimedWord {
  startMs: number;
  endMs?: number;
}

const powerOf = (db: number): number => 10 ** (db / 10);

/** Quiet level of a recording: the loudness below which 10% of its frames fall. */
export function noiseFloorDb(env: Float32Array): number {
  if (env.length === 0) return Infinity;
  const sorted = Float32Array.from(env).sort();
  return sorted[Math.floor((sorted.length - 1) * FLOOR_QUANTILE)]!;
}

/**
 * How many dB quieter the word's span is after cancelling; null when it cannot be measured
 * (too short, past the end of the audio, or too close to the recording's quiet level).
 */
export function removedDb(
  word: TimedWord,
  mic: Float32Array,
  cleaned: Float32Array,
  floorDb: number,
): number | null {
  const endMs = word.endMs ?? word.startMs + 300;
  const from = Math.max(0, Math.floor((word.startMs - PAD_MS) / FRAME_MS));
  const to = Math.min(mic.length, Math.ceil((Math.max(endMs, word.startMs) + PAD_MS) / FRAME_MS));
  if ((to - from) * FRAME_MS < MIN_SPAN_MS) return null;
  let before = 0;
  let after = 0;
  for (let i = from; i < to; i++) {
    before += powerOf(mic[i]!);
    after += powerOf(cleaned[i]!);
  }
  const n = to - from;
  const beforeDb = 10 * Math.log10(before / n);
  if (beforeDb < floorDb + MIN_ABOVE_FLOOR_DB) return null;
  return beforeDb - 10 * Math.log10(after / n);
}

/**
 * Words to drop as echo, from the measurements.  `words` are the mic words in time order;
 * `textEcho` are those the text and loudness rules already treat as echo.  A word is a candidate
 * when its loudness fell by `thresholdDb`.  Candidates (and text echo) form a chain while at most
 * CHAIN_GAP_MS separates neighbours and no other word sits between them.  A chain of 3 or more
 * drops its measured candidates, and so does a chain of 2 with one text echo word.  A lone
 * candidate is kept.  Mismatched envelope lengths mean the canceller output cannot be trusted:
 * nothing is dropped.
 */
export function removedEchoWords<W extends TimedWord>(
  words: readonly W[],
  textEcho: ReadonlySet<W>,
  mic: Float32Array,
  cleaned: Float32Array,
  thresholdDb = ECHO_REMOVED_DB,
): Set<W> {
  const drop = new Set<W>();
  if (mic.length !== cleaned.length || mic.length === 0) return drop;
  const floorDb = noiseFloorDb(mic);
  let chain: { word: W; text: boolean }[] = [];
  const endChain = (): void => {
    const text = chain.filter((c) => c.text).length;
    if (chain.length >= MIN_CHAIN || (chain.length >= MIN_CHAIN_WITH_TEXT && text > 0)) {
      for (const c of chain) if (!c.text) drop.add(c.word);
    }
    chain = [];
  };
  for (const w of words) {
    const text = textEcho.has(w);
    const db = text ? null : removedDb(w, mic, cleaned, floorDb);
    const candidate = text || (db !== null && db >= thresholdDb);
    if (!candidate) {
      endChain();
      continue;
    }
    const prev = chain.at(-1)?.word;
    if (prev && w.startMs - (prev.endMs ?? prev.startMs + 300) > CHAIN_GAP_MS) endChain();
    chain.push({ word: w, text });
  }
  endChain();
  return drop;
}
