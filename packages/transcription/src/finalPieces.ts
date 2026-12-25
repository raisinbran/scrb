import { open, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { MODEL_RATE, wavHeader } from './audio.js';
import type { ToolPaths } from './config.js';
import {
  detectSpeech,
  transcribeWholeFile,
  type VadSpan,
  type WhisperWord,
  type WholeFileOptions,
} from './whisper.js';

const MINUTE_MS = 60_000;
/** Measured on AMI: docs/research/final-pass-pieces-results-20261224.md. */
const PIECE_MIN_MS = 8 * MINUTE_MS;
const PIECE_MAX_MS = 12 * MINUTE_MS;

const HEADER_BYTES = 44;
const BYTES_PER_MS = (MODEL_RATE * 2) / 1000;

/**
 * Where to divide a track: the start, each cut, and the end.  Cuts fall only where the detector
 * heard a pause: the longest one between 8 and 12 minutes after the cut before, else the next one.
 * Speech is never cut, so a track without pauses stays whole.
 */
export function pieceCuts(speech: VadSpan[], durationMs: number): number[] {
  const pauses: VadSpan[] = [];
  let heard = 0;
  for (const s of speech) {
    if (s.startMs > heard) pauses.push({ startMs: heard, endMs: s.startMs });
    heard = Math.max(heard, s.endMs);
  }
  if (durationMs > heard) pauses.push({ startMs: heard, endMs: durationMs });

  const cuts = [0];
  let from = 0;
  while (durationMs - from > PIECE_MAX_MS) {
    const early = from + PIECE_MIN_MS;
    const late = from + PIECE_MAX_MS;
    let cut: number | undefined;
    let longest = 0;
    for (const p of pauses) {
      const middle = Math.round((p.startMs + p.endMs) / 2);
      if (middle >= early && middle <= late && p.endMs - p.startMs > longest) {
        longest = p.endMs - p.startMs;
        cut = middle;
      }
    }
    // A long silence may reach into the window from either side.
    if (cut === undefined) {
      const p = pauses.find((p) => p.startMs < late && p.endMs > early);
      if (p) cut = Math.round((Math.max(p.startMs, early) + Math.min(p.endMs, late)) / 2);
    }
    if (cut === undefined) {
      const next = pauses.find((p) => p.startMs >= late);
      if (next) cut = Math.round((next.startMs + next.endMs) / 2);
    }
    if (cut === undefined || cut >= durationMs) break;
    cuts.push(cut);
    from = cut;
  }
  cuts.push(durationMs);
  return cuts;
}

/** Audio bytes of a 16 kHz mono 16-bit WAV as written by the final pass; null for any other layout. */
async function wavDataBytes(path: string): Promise<number | null> {
  const file = await open(path, 'r');
  try {
    const head = Buffer.alloc(HEADER_BYTES);
    const { bytesRead } = await file.read(head, 0, HEADER_BYTES, 0);
    const ok =
      bytesRead === HEADER_BYTES &&
      head.toString('ascii', 0, 4) === 'RIFF' &&
      head.toString('ascii', 36, 40) === 'data' &&
      head.readUInt16LE(20) === 1 &&
      head.readUInt16LE(22) === 1 &&
      head.readUInt32LE(24) === MODEL_RATE &&
      head.readUInt16LE(34) === 16;
    return ok ? head.readUInt32LE(40) : null;
  } finally {
    await file.close();
  }
}

/** Copies the audio bytes from `start` up to `end`, counted from the first sample. */
async function writePiece(from: string, to: string, start: number, end: number): Promise<void> {
  const source = await open(from, 'r');
  try {
    const target = await open(to, 'w', 0o600);
    try {
      const bytes = end - start;
      await target.write(wavHeader(bytes));
      const buf = Buffer.alloc(1 << 20);
      for (let done = 0; done < bytes;) {
        const want = Math.min(buf.length, bytes - done);
        const position = HEADER_BYTES + start + done;
        const { bytesRead } = await source.read(buf, 0, want, position);
        if (bytesRead === 0) throw new Error('track ended before its stated length');
        await target.write(buf, 0, bytesRead);
        done += bytesRead;
      }
    } finally {
      await target.close();
    }
  } finally {
    await source.close();
  }
}

export interface PieceOptions extends WholeFileOptions {
  /** Returns the saved words for this stretch of the track, or runs `decode` and saves them. */
  keep: (
    index: number,
    range: [number, number],
    decode: () => Promise<WhisperWord[]>,
  ) => Promise<WhisperWord[]>;
}

/**
 * Transcribes a long track in pieces of about 10 minutes, each saved as it finishes.  A track of
 * 12 minutes or less, or one that cannot be divided, is transcribed whole.
 */
export async function transcribeInPieces(
  tools: ToolPaths,
  wavPath: string,
  workDir: string,
  options: PieceOptions,
): Promise<WhisperWord[]> {
  const { keep, onFraction, ...whole } = options;
  const bytes = await wavDataBytes(wavPath).catch(() => null);
  const durationMs = bytes === null ? null : Math.floor(bytes / BYTES_PER_MS);
  let speech: VadSpan[] | undefined;
  if (durationMs !== null && durationMs > PIECE_MAX_MS) {
    try {
      speech = await detectSpeech(tools, options.vadModel, wavPath, options.signal);
    } catch (failure) {
      if (options.signal?.aborted) throw failure;
    }
  }
  if (bytes === null || durationMs === null || !speech) {
    return transcribeWholeFile(tools, wavPath, workDir, {
      ...whole,
      ...(onFraction ? { onFraction } : {}),
    });
  }

  const cuts = pieceCuts(speech, durationMs);
  const piece = join(workDir, 'piece.wav');
  const words: WhisperWord[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const [startMs, endMs] = [cuts[i]!, cuts[i + 1]!];
    const heard = await keep(i, [startMs, endMs], async () => {
      try {
        const end = i + 2 === cuts.length ? bytes : endMs * BYTES_PER_MS;
        await writePiece(wavPath, piece, startMs * BYTES_PER_MS, end);
        return await transcribeWholeFile(tools, piece, workDir, {
          ...whole,
          onFraction: (f) => onFraction?.((startMs + f * (endMs - startMs)) / durationMs),
        });
      } finally {
        await rm(piece, { force: true }).catch(() => undefined);
      }
    });
    onFraction?.(endMs / durationMs);
    for (const w of heard) {
      words.push({ ...w, startMs: w.startMs + startMs, endMs: w.endMs + startMs });
    }
  }
  return words;
}
