import { describe, expect, it } from 'vitest';
import { dropRoomEcho } from '../src/finalPass.js';
import { ECHO_REMOVED_DB, noiseFloorDb, removedDb, removedEchoWords } from '../src/echoRemoved.js';

const FRAMES = 1000; // 10 s of 10 ms frames
const QUIET = -60;
const SPEECH = -30;

/** Envelope with speech level inside each [startMs, endMs) span and quiet elsewhere. */
function envelope(spans: [number, number][], level = SPEECH): Float32Array {
  const env = new Float32Array(FRAMES).fill(QUIET);
  for (const [a, b] of spans) for (let i = a / 10; i < b / 10; i++) env[i] = level;
  return env;
}

const word = (text: string, startMs: number, endMs = startMs + 300) => ({ text, startMs, endMs });

/** Words 400 ms apart starting at 1 s, one per slot. */
const row = (n: number, step = 400, from = 1000) =>
  Array.from({ length: n }, (_, i) => word(`w${i}`, from + i * step));
const spansOf = (ws: { startMs: number; endMs: number }[]): [number, number][] =>
  ws.map((w) => [w.startMs, w.endMs]);

describe('removedDb', () => {
  it('measures the loudness drop over a word', () => {
    const w = word('a', 2000);
    const mic = envelope([[2000, 2300]]);
    const cleaned = envelope([[2000, 2300]], SPEECH - 20);
    expect(removedDb(w, mic, cleaned, noiseFloorDb(mic))).toBeGreaterThan(15);
  });

  it('cannot measure a word at the quiet level', () => {
    const w = word('a', 2000);
    const mic = envelope([[5000, 5300]]);
    expect(removedDb(w, mic, mic, noiseFloorDb(mic))).toBeNull();
  });

  it('cannot measure past the end of the audio', () => {
    const mic = envelope([[2000, 2300]]);
    expect(removedDb(word('a', 20_000), mic, mic, noiseFloorDb(mic))).toBeNull();
  });
});

describe('removedEchoWords', () => {
  const echoed = row(4);
  const mic = envelope(spansOf(echoed));

  it('drops a chain of three or more words the canceller removed', () => {
    const cleaned = envelope(spansOf(echoed), SPEECH - 25);
    expect([...removedEchoWords(echoed, new Set(), mic, cleaned)]).toEqual(echoed);
  });

  it('keeps words the canceller left alone (the user talking)', () => {
    const cleaned = envelope(spansOf(echoed), SPEECH - 2);
    expect(removedEchoWords(echoed, new Set(), mic, cleaned).size).toBe(0);
  });

  it('keeps a lone candidate and a pair without text support', () => {
    const cleaned = envelope(spansOf(echoed.slice(0, 2)), SPEECH - 25);
    cleaned.set(mic.slice(1000 / 10 + 800 / 10), 1000 / 10 + 800 / 10);
    expect(removedEchoWords(echoed, new Set(), mic, cleaned).size).toBe(0);
  });

  it('drops a pair that sits beside a text-matched echo word', () => {
    const three = echoed.slice(0, 3);
    const m = envelope(spansOf(three));
    const cleaned = envelope(spansOf(three), SPEECH - 25);
    const drop = removedEchoWords(three, new Set([three[0]!]), m, cleaned);
    expect([...drop]).toEqual(three.slice(1));
  });

  it('breaks the chain at a word that was not removed', () => {
    const six = row(6, 600);
    const m = envelope(spansOf(six));
    const cleaned = envelope(spansOf(six), SPEECH - 25);
    // word 3 stays loud: chains of 3 and 2 remain, only the first qualifies
    for (let i = six[3]!.startMs / 10; i < six[3]!.endMs / 10; i++) cleaned[i] = SPEECH;
    // padding of 150 ms lets neighbours see part of word 3, so make them clearly removed
    const drop = removedEchoWords(six, new Set(), m, cleaned);
    expect(drop.has(six[3]!)).toBe(false);
    expect(drop.has(six[0]!)).toBe(true);
  });

  it('breaks the chain across a long gap', () => {
    const far = [word('a', 1000), word('b', 1400), word('c', 5000)];
    const m = envelope(spansOf(far));
    const cleaned = envelope(spansOf(far), SPEECH - 25);
    expect(removedEchoWords(far, new Set(), m, cleaned).size).toBe(0);
  });

  it('drops nothing when the two envelopes differ in length', () => {
    const cleaned = new Float32Array(FRAMES - 1).fill(-90);
    expect(removedEchoWords(echoed, new Set(), mic, cleaned).size).toBe(0);
  });

  it('uses the documented starting threshold', () => {
    expect(ECHO_REMOVED_DB).toBe(10);
  });
});

describe('dropRoomEcho with a cancelled mic', () => {
  it("removes echo whisper heard differently, and leaves today's result without it", () => {
    const mic = row(4);
    const meeting = [word('unrelated', 1000)];
    const env = envelope(spansOf(mic));
    const flat = new Float32Array(FRAMES).fill(QUIET);
    const without = dropRoomEcho(mic, meeting, { mic: env, meeting: flat });
    expect(without).toEqual(mic);
    const cleaned = envelope(spansOf(mic), SPEECH - 25);
    const withRemoval = dropRoomEcho(mic, meeting, { mic: env, meeting: flat, cleaned });
    expect(withRemoval).toEqual([]);
  });

  it('keeps near-end words the canceller did not touch', () => {
    const mic = row(4);
    const env = envelope(spansOf(mic));
    const kept = dropRoomEcho(mic, [], { mic: env, meeting: env, cleaned: env });
    expect(kept).toEqual(mic);
  });
});
