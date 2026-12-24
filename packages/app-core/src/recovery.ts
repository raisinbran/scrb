import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

/** Repairs and seals a meeting's audio after a crash or at Stop. See docs/plans/crash-safe-chunks.md. */

export type TrackName = 'microphone' | 'meeting';
const TRACKS: readonly TrackName[] = ['microphone', 'meeting'];

export interface SealedChunk {
  file: string;
  seq: number;
  startNs: number;
  endNs: number;
  rate: number;
  preSkip: number;
  openReason: string;
  closeReason: string;
  state: 'complete' | 'recovered';
}

export interface AudioSpan {
  /** `possiblyMissing`: whole-computer audio sends nothing while the computer is silent. */
  kind: 'paused' | 'audioMissing' | 'possiblyMissing' | 'computerAsleep';
  track: TrackName | 'both';
  startNs: number;
  endNs: number;
}

export interface SealedTrack {
  schemaVersion: 2;
  origin: 'recorded';
  endedBy: 'stop' | 'crash';
  endNs: number;
  chunks: SealedChunk[];
  gaps: AudioSpan[];
}

export interface RecoveredAudio {
  outcome: 'ready' | 'recovered' | 'writerAlive';
  /** Where the recording ended on the timeline. */
  endNs: number;
  tracks: Partial<Record<TrackName, SealedTrack>>;
  /** All spans in timeline order, ready for `transcript.json`. */
  gaps: AudioSpan[];
}

export type DecodeRecoveryChunk = (path: string, signal?: AbortSignal) => Promise<Int16Array>;

const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let value = (index << 24) >>> 0;
  for (let bit = 0; bit < 8; bit += 1) {
    value = value & 0x80000000 ? ((value << 1) ^ 0x04c11db7) >>> 0 : (value << 1) >>> 0;
  }
  return value;
});

function oggCrc(bytes: Uint8Array): number {
  let crc = 0;
  for (const byte of bytes)
    crc = ((crc << 8) ^ (CRC_TABLE[((crc >>> 24) ^ byte) & 255] ?? 0)) >>> 0;
  return crc;
}

interface Page {
  start: number;
  end: number;
  flags: number;
  granule: bigint;
  bodyStart: number;
}

/** The pages from the start whose checksums pass. Stops at the first bad one. */
export function readPages(data: Buffer): Page[] {
  const pages: Page[] = [];
  let at = 0;
  while (at + 27 <= data.length && data.toString('latin1', at, at + 4) === 'OggS') {
    const segments = data[at + 26] ?? 0;
    const bodyStart = at + 27 + segments;
    if (bodyStart > data.length) break;
    let bodySize = 0;
    for (let i = 0; i < segments; i += 1) bodySize += data[at + 27 + i] ?? 0;
    const end = bodyStart + bodySize;
    if (end > data.length) break;
    const page = Buffer.from(data.subarray(at, end));
    const stored = page.readUInt32LE(22);
    page.writeUInt32LE(0, 22);
    if (oggCrc(page) !== stored) break;
    pages.push({
      start: at,
      end,
      flags: data[at + 5] ?? 0,
      granule: data.readBigUInt64LE(at + 6),
      bodyStart,
    });
    at = end;
  }
  return pages;
}

interface ChunkFacts {
  seq: number;
  startNs: number;
  rate: number;
  preSkip: number;
  openReason: string;
  endNs: number;
}

/** Reads a chunk's own facts, so the chunk files alone can rebuild the list. */
function chunkFacts(data: Buffer, pages: Page[]): ChunkFacts | null {
  const [head, tags] = pages;
  const lastAudio = pages.at(-1);
  if (!head || !tags || !lastAudio || pages.length < 3) return null;
  if (data.toString('latin1', head.bodyStart, head.bodyStart + 8) !== 'OpusHead') return null;
  const preSkip = data.readUInt16LE(head.bodyStart + 10);
  const fields = new Map<string, string>();
  let at = tags.bodyStart + 8;
  at += 4 + data.readUInt32LE(at);
  const count = data.readUInt32LE(at);
  at += 4;
  for (let i = 0; i < count; i += 1) {
    const size = data.readUInt32LE(at);
    const [key, ...value] = data.toString('utf8', at + 4, at + 4 + size).split('=');
    fields.set(key ?? '', value.join('='));
    at += 4 + size;
  }
  const startNs = Number(fields.get('START_NS'));
  const rate = Number(fields.get('RATE'));
  const seq = Number(fields.get('SEQUENCE'));
  if (![startNs, rate, seq].every(Number.isFinite)) return null;
  const samples48 = Math.max(Number(lastAudio.granule) - preSkip, 0);
  return {
    seq,
    startNs,
    rate,
    preSkip,
    openReason: fields.get('OPEN_REASON') ?? 'unknown',
    endNs: startNs + Math.round((samples48 / 48000) * 1e9),
  };
}

function writeSafely(path: string, data: Buffer): void {
  const temporary = `${path}.tmp`;
  const fd = openSync(temporary, 'w');
  writeFileSync(fd, data);
  fsyncSync(fd);
  closeSync(fd);
  renameSync(temporary, path);
}

function moveToDamaged(folder: string, name: string): void {
  mkdirSync(join(folder, 'damaged'), { recursive: true });
  renameSync(join(folder, name), join(folder, 'damaged', name));
}

/** Turns a `.part` into a finished chunk from its good pages. Safe to repeat. */
function repairPart(folder: string, name: string): void {
  const finished = name.replace(/\.part$/, '');
  const partPath = join(folder, name);
  if (existsSync(join(folder, finished))) {
    rmSync(partPath);
    return;
  }
  const data = readFileSync(partPath);
  const pages = readPages(data);
  const last = pages.at(-1);
  if (!last || pages.length < 3 || !chunkFacts(data, pages)) return moveToDamaged(folder, name);
  const repaired = Buffer.from(data.subarray(0, last.end));
  repaired[last.start + 5] = last.flags | 4;
  repaired.writeUInt32LE(0, last.start + 22);
  repaired.writeUInt32LE(oggCrc(repaired.subarray(last.start)), last.start + 22);
  writeSafely(join(folder, finished), repaired);
  rmSync(partPath);
}

function readLogLines<T>(path: string): T[] {
  if (!existsSync(path)) return [];
  const lines: T[] = [];
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    try {
      if (line) lines.push(JSON.parse(line) as T);
    } catch {
      // A cut-off line is the expected result of a crash mid-write.
    }
  }
  return lines;
}

interface SessionEvent {
  event:
    | 'open'
    | 'meetingOpened'
    | 'meetingFailed'
    /** Windows: the picked app closed, so its stream was closed too. */
    | 'meetingAppClosed'
    | 'restart'
    | 'pause'
    | 'resume'
    | 'pauseFailed'
    | 'stop';
  wholeComputer?: boolean;
  followApp?: string;
  atNs: number;
  seq: number;
}

/** Only a complete final log line proves that the user explicitly stopped recording. */
function terminalStopNs(audioDir: string): number | null {
  const path = join(audioDir, 'session.log');
  if (!existsSync(path)) return null;
  const content = readFileSync(path, 'utf8');
  if (!content.endsWith('\n')) return null;
  const start = content.lastIndexOf('\n', content.length - 2) + 1;
  let parsed: unknown;
  try {
    parsed = JSON.parse(content.slice(start, -1));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  if (
    record['event'] !== 'stop' ||
    typeof record['commandId'] !== 'string' ||
    !record['commandId'].trim() ||
    !Number.isSafeInteger(record['atNs']) ||
    (record['atNs'] as number) < 0 ||
    !Number.isSafeInteger(record['seq']) ||
    (record['seq'] as number) <= 0
  )
    return null;
  return record['atNs'] as number;
}

/** Paused spans the session log confirms. A pause with no resume runs to the end of the meeting. */
function pausedSpans(audioDir: string, endNs: number): { startNs: number; endNs: number }[] {
  // File order, not `seq`: each restarted worker numbers its own lines from 1.
  const events = readLogLines<SessionEvent>(join(audioDir, 'session.log'));
  const spans: { startNs: number; endNs: number }[] = [];
  let openedAt: number | null = null;
  for (const { event, atNs } of events) {
    if (event === 'pause') openedAt = atNs;
    if (event === 'resume' && openedAt !== null) {
      spans.push({ startNs: openedAt, endNs: atNs });
      openedAt = null;
    }
  }
  if (openedAt !== null) spans.push({ startNs: openedAt, endNs: Math.max(endNs, openedAt) });
  return spans;
}

/** When each restarted worker opened on the timeline. */
function restartTimes(audioDir: string): number[] {
  return readLogLines<SessionEvent>(join(audioDir, 'session.log'))
    .filter(({ event }) => event === 'restart')
    .map(({ atNs }) => atNs);
}

const MIN_GAP_NS = 2_000_000;
// One 16-bit LSB is the largest sample treated as silence; ten seconds filters ordinary pauses.
export const DIGITAL_SILENCE_MAX_SAMPLE = 1;
export const DIGITAL_SILENCE_MIN_NS = 10_000_000_000;
const RECOVERY_SAMPLE_RATE = 16_000;
const MAX_SILENCE_SCAN_CHUNKS_PER_BATCH = 2;
const SILENCE_SCAN_CHUNK_TIMEOUT_MS = 5_000;

export type DigitalSilenceScanStatus = 'pending' | 'complete' | 'incomplete' | 'unavailable';

interface TrackSilenceScan {
  nextChunk: number;
  runStartNs: number | null;
  runSamples: number;
  previousSampleEndNs: number | null;
  previousChunkIndex: number | null;
  gaps: AudioSpan[];
}

interface DigitalSilenceScan {
  schemaVersion: 1;
  status: DigitalSilenceScanStatus;
  hadDecodeFailure: boolean;
  tracks: Partial<Record<TrackName, TrackSilenceScan>>;
}

function readSilenceScan(audioDir: string): DigitalSilenceScan | null {
  try {
    const saved = JSON.parse(
      readFileSync(join(audioDir, 'digital-silence.json'), 'utf8'),
    ) as DigitalSilenceScan | null;
    return saved?.schemaVersion === 1 ? saved : null;
  } catch {
    return null;
  }
}

function writeSilenceScan(audioDir: string, scan: DigitalSilenceScan): void {
  writeSafely(join(audioDir, 'digital-silence.json'), Buffer.from(JSON.stringify(scan, null, 2)));
}

function newTrackSilenceScan(): TrackSilenceScan {
  return {
    nextChunk: 0,
    runStartNs: null,
    runSamples: 0,
    previousSampleEndNs: null,
    previousChunkIndex: null,
    gaps: [],
  };
}

function wholeComputerSession(audioDir: string): boolean {
  return readLogLines<SessionEvent>(join(audioDir, 'session.log')).some(
    ({ event, wholeComputer, followApp }) =>
      event === 'open' && (wholeComputer === true || Boolean(followApp)),
  );
}

function appendSilentRun(
  state: TrackSilenceScan,
  track: TrackName,
  wholeComputer: boolean,
  endNs: number,
): void {
  if (
    state.runStartNs !== null &&
    state.runSamples >= (DIGITAL_SILENCE_MIN_NS * RECOVERY_SAMPLE_RATE) / 1e9
  ) {
    state.gaps.push({
      kind: track === 'meeting' && wholeComputer ? 'possiblyMissing' : 'audioMissing',
      track,
      startNs: state.runStartNs,
      endNs,
    });
  }
  state.runStartNs = null;
  state.runSamples = 0;
}

/** Scans at most two saved chunks; each committed chunk can be resumed after a restart. */
export async function scanDigitalSilenceBatch(
  audioDir: string,
  decode: DecodeRecoveryChunk | null,
  signal: AbortSignal,
): Promise<DigitalSilenceScanStatus> {
  const scan = readSilenceScan(audioDir) ?? {
    schemaVersion: 1 as const,
    status: 'pending' as const,
    hadDecodeFailure: false,
    tracks: {},
  };
  if (scan.status === 'complete' || scan.status === 'unavailable') return scan.status;

  const sealed = new Map<TrackName, SealedTrack>();
  for (const track of TRACKS) {
    try {
      const value = JSON.parse(
        readFileSync(join(audioDir, track, 'chunks.json'), 'utf8'),
      ) as SealedTrack;
      if (value.schemaVersion === 2) sealed.set(track, value);
    } catch {
      // A missing track has no saved samples to inspect.
    }
  }
  for (const track of sealed.keys()) scan.tracks[track] ??= newTrackSilenceScan();
  if (sealed.size === 0) {
    scan.status = 'complete';
    return scan.status;
  }
  if (decode === null) {
    scan.status = 'unavailable';
    writeSilenceScan(audioDir, scan);
    return scan.status;
  }

  const wholeComputer = wholeComputerSession(audioDir);
  const scanEndNs = Math.max(...[...sealed.values()].map((manifest) => manifest.endNs));
  const pauses = pausedSpans(audioDir, scanEndNs);
  let remaining = MAX_SILENCE_SCAN_CHUNKS_PER_BATCH;
  for (const [track, manifest] of sealed) {
    const state = scan.tracks[track] ?? newTrackSilenceScan();
    scan.tracks[track] = state;
    while (remaining > 0 && state.nextChunk < manifest.chunks.length) {
      if (signal.aborted) return scan.status;
      const index = state.nextChunk;
      const chunk = manifest.chunks[index];
      if (!chunk) break;
      const previous = index > 0 ? manifest.chunks[index - 1] : undefined;
      const continuousRollover =
        previous !== undefined &&
        previous.closeReason === 'rollover' &&
        chunk.openReason === 'rollover' &&
        previous.rate === chunk.rate &&
        previous.preSkip === chunk.preSkip &&
        state.previousSampleEndNs !== null &&
        Math.abs(chunk.startNs - state.previousSampleEndNs) <= ROLLOVER_JITTER_NS &&
        !pauses.some(
          (pause) =>
            state.previousSampleEndNs !== null &&
            state.previousSampleEndNs <= pause.startNs &&
            pause.endNs <= chunk.startNs,
        );
      if (state.previousChunkIndex !== null && !continuousRollover) {
        appendSilentRun(state, track, wholeComputer, state.previousSampleEndNs ?? chunk.startNs);
      }

      const timeout = AbortSignal.timeout(SILENCE_SCAN_CHUNK_TIMEOUT_MS);
      const chunkSignal = AbortSignal.any([signal, timeout]);
      let samples: Int16Array;
      try {
        samples = await decode(join(audioDir, track, chunk.file), chunkSignal);
      } catch {
        if (signal.aborted) return scan.status;
        scan.hadDecodeFailure = true;
        appendSilentRun(state, track, wholeComputer, state.previousSampleEndNs ?? chunk.startNs);
        state.previousSampleEndNs = null;
        state.previousChunkIndex = null;
        state.nextChunk += 1;
        remaining -= 1;
        writeSilenceScan(audioDir, scan);
        continue;
      }

      for (let sampleIndex = 0; sampleIndex < samples.length; sampleIndex += 1) {
        const sampleNs = chunk.startNs + Math.round((sampleIndex * 1e9) / RECOVERY_SAMPLE_RATE);
        const sample = samples[sampleIndex] ?? 0;
        if (Math.abs(sample) <= DIGITAL_SILENCE_MAX_SAMPLE) {
          state.runStartNs ??= sampleNs;
          state.runSamples += 1;
        } else if (state.runStartNs !== null) {
          appendSilentRun(state, track, wholeComputer, sampleNs);
        }
      }
      state.previousSampleEndNs =
        chunk.startNs + Math.round((samples.length * 1e9) / RECOVERY_SAMPLE_RATE);
      state.previousChunkIndex = index;
      state.nextChunk += 1;
      remaining -= 1;
      writeSilenceScan(audioDir, scan);
    }
  }

  const finished = [...sealed.entries()].every(
    ([track, manifest]) => (scan.tracks[track]?.nextChunk ?? 0) >= manifest.chunks.length,
  );
  if (finished) {
    for (const [track] of sealed) {
      const state = scan.tracks[track];
      if (state && state.runStartNs !== null && state.previousSampleEndNs !== null)
        appendSilentRun(state, track, wholeComputer, state.previousSampleEndNs);
    }
    scan.status = scan.hadDecodeFailure ? 'incomplete' : 'complete';
  } else {
    scan.status = 'pending';
  }
  writeSilenceScan(audioDir, scan);
  return scan.status;
}

// A planned chunk rollover leaves a few tens of milliseconds between chunks: 32 ms, the only
// figure measured (a real meeting), is inaudible. 50 ms leaves headroom without hiding a
// truncated chunk tail. A gap that small between two rollover chunks is not a loss; any other
// reason, such as permission, device or discontinuity, is still reported.
const ROLLOVER_JITTER_NS = 50_000_000;

// Why a chunk reopened when the stream itself failed. Not the Mac's `streamDead`, which a silent
// computer also causes.
const KNOWN_LOSS_REASONS = new Set(['device', 'serviceRestarted']);

// Timing rounds at each pause and packet edge, so a span this close to a pause is that pause.
const EDGE_TOLERANCE_NS = 100_000_000;

// On the Mac, a stretch of rollover chunks follows the device clock, which runs a few ppm off the host clock that
// stamps pauses. A chunk end this long into such a stretch can sit that far from the pause it ends at. 50 ppm is
// several times the measured 5 to 6 ppm and still only 1.4 s after 8 hours. Not platform-gated: Windows chunks are
// host-stamped and do not drift, so there it only widens the start edge a little, and the end edge stays tight.
const DEVICE_CLOCK_DRIFT_PPM = 50;

// Normal first chunks start within 30 ms on Windows. A later one means the track failed to open.
const WINDOWS_LATE_START_NS = 100_000_000;
// The Mac's system-audio tap and microphone take a fraction of a second to a second to deliver
// their first buffer after Start, and nothing was said before it.
const MAC_LATE_START_NS = 2_000_000_000;

/** How late a track's first chunk may start before the time before it is reported as missing. */
export function lateStartNsFor(platform: string): number {
  return platform === 'darwin' ? MAC_LATE_START_NS : WINDOWS_LATE_START_NS;
}

function trackGaps(
  track: TrackName,
  chunks: SealedChunk[],
  paused: { startNs: number; endNs: number }[],
  restarts: number[],
  lateStartNs: number,
): AudioSpan[] {
  const gaps: AudioSpan[] = [];
  const firstStart = chunks[0]?.startNs;
  // Nothing before the restart survived, so no earlier chunk can show where the gap begins.
  if (firstStart !== undefined && restarts.some((at) => at <= firstStart)) {
    gaps.push({ kind: 'audioMissing', track, startNs: 0, endNs: firstStart });
  } else if (firstStart !== undefined) {
    const late: AudioSpan = { kind: 'audioMissing', track, startNs: 0, endNs: firstStart };
    const unpaused = withoutPaused(late, paused);
    const lateNs = unpaused.reduce((sum, piece) => sum + piece.endNs - piece.startNs, 0);
    if (lateNs >= lateStartNs) gaps.push(late);
  }
  for (let i = 1; i < chunks.length; i += 1) {
    const startNs = chunks[i - 1]?.endNs ?? 0;
    const endNs = chunks[i]?.startNs ?? 0;
    if (endNs - startNs < MIN_GAP_NS) continue;
    if (
      endNs - startNs < ROLLOVER_JITTER_NS &&
      chunks[i - 1]?.closeReason === 'rollover' &&
      chunks[i]?.openReason === 'rollover'
    ) {
      continue;
    }
    // The last chunk that opened on the host clock anchors the stretch; a discontinuity may or may not have.
    let anchor = i - 1;
    while (anchor > 0 && ['rollover', 'discontinuity'].includes(chunks[anchor]?.openReason ?? '')) {
      anchor -= 1;
    }
    const stretchNs = Math.max(startNs - (chunks[anchor]?.startNs ?? startNs), 0);
    const startToleranceNs = EDGE_TOLERANCE_NS + (stretchNs * DEVICE_CLOCK_DRIFT_PPM) / 1e6;
    const confirmed = paused.some(
      (span) =>
        span.startNs - startNs <= startToleranceNs &&
        startNs - span.startNs <= startToleranceNs &&
        Math.abs(span.endNs - endNs) <= EDGE_TOLERANCE_NS,
    );
    if (confirmed) continue;
    const asleep = chunks[i - 1]?.closeReason === 'sleep';
    gaps.push({ kind: asleep ? 'computerAsleep' : 'audioMissing', track, startNs, endNs });
  }
  return gaps;
}

/** A pause lost nothing, so a worker that was down across one leaves only the time around it. */
function withoutPaused(gap: AudioSpan, paused: { startNs: number; endNs: number }[]): AudioSpan[] {
  let pieces = [gap];
  for (const span of paused) {
    pieces = pieces.flatMap((piece) =>
      span.endNs <= piece.startNs || span.startNs >= piece.endNs
        ? [piece]
        : [
            { ...piece, endNs: span.startNs },
            { ...piece, startNs: span.endNs },
          ],
    );
  }
  return pieces.filter((piece) => piece.endNs - piece.startNs >= MIN_GAP_NS);
}

function sealTrack(
  audioDir: string,
  track: TrackName,
  endedBy: SealedTrack['endedBy'],
): Omit<SealedTrack, 'gaps'> | null {
  const folder = join(audioDir, track);
  if (!existsSync(folder)) return null;
  // Leftovers go first: repairing a part writes and renames a file of the same name.
  for (const name of readdirSync(folder)) {
    if (name.endsWith('.tmp')) rmSync(join(folder, name));
  }
  for (const name of readdirSync(folder)) {
    if (name.endsWith('.opus.part')) repairPart(folder, name);
  }
  const logged = new Map(
    readLogLines<{ file: string; closeReason: string }>(join(folder, 'chunks.log')).map((line) => [
      line.file,
      line,
    ]),
  );
  const chunks: SealedChunk[] = [];
  for (const file of readdirSync(folder)
    .filter((name) => name.endsWith('.opus'))
    .sort()) {
    const data = readFileSync(join(folder, file));
    const facts = chunkFacts(data, readPages(data));
    if (!facts) {
      moveToDamaged(folder, file);
      continue;
    }
    const close = logged.get(file)?.closeReason;
    chunks.push({
      ...facts,
      file,
      closeReason: close ?? 'unknown',
      state: close ? 'complete' : 'recovered',
    });
  }
  return {
    schemaVersion: 2,
    origin: 'recorded',
    endedBy,
    endNs: chunks.at(-1)?.endNs ?? 0,
    chunks,
  };
}

/** A damaged list is rebuilt from the chunks. A newer one is refused, so it is never overwritten. */
function readSealed(path: string): SealedTrack | null {
  if (!existsSync(path)) return null;
  let sealed: SealedTrack;
  try {
    sealed = JSON.parse(readFileSync(path, 'utf8')) as SealedTrack;
  } catch {
    return null;
  }
  if (sealed.schemaVersion > 2) throw new Error(`${path} is from a newer version`);
  return sealed;
}

/**
 * All spans of a sealed meeting in timeline order. Track metadata comes from `chunks.json`,
 * confirmed pauses from the session log, and sample-verified silence from the resumable sidecar.
 */
export function readSealedGaps(audioDir: string, endNs: number): AudioSpan[] {
  const gaps: AudioSpan[] = pausedSpans(audioDir, endNs).map((span) => ({
    kind: 'paused',
    track: 'both',
    ...span,
  }));
  for (const track of TRACKS) {
    const path = join(audioDir, track, 'chunks.json');
    if (!existsSync(path)) continue;
    gaps.push(...(JSON.parse(readFileSync(path, 'utf8')) as SealedTrack).gaps);
  }
  const scan = readSilenceScan(audioDir);
  if (scan) {
    for (const track of TRACKS) {
      for (const gap of scan.tracks[track]?.gaps ?? []) {
        let pieces = [gap];
        for (const existing of gaps.filter((candidate) => candidate.track === track)) {
          pieces = pieces.flatMap((piece) =>
            existing.endNs <= piece.startNs || existing.startNs >= piece.endNs
              ? [piece]
              : [
                  { ...piece, endNs: existing.startNs },
                  { ...piece, startNs: existing.endNs },
                ],
          );
        }
        gaps.push(...pieces.filter((piece) => piece.endNs - piece.startNs >= MIN_GAP_NS));
      }
    }
  }
  return gaps.sort((a, b) => a.startNs - b.startNs);
}

/**
 * Seals both tracks. Every step can be repeated, so a crash here just runs it again.
 * `isWriterAlive` must use the real lock: a live worker's files are left alone.
 */
export async function sealAudio(
  audioDir: string,
  isWriterAlive: () => Promise<boolean>,
  lateStartNs: number = WINDOWS_LATE_START_NS,
): Promise<RecoveredAudio> {
  if (await isWriterAlive()) return { outcome: 'writerAlive', endNs: 0, tracks: {}, gaps: [] };

  const logsPresent = TRACKS.some((track) => existsSync(join(audioDir, track, 'chunks.log')));
  const sealed = TRACKS.map((track) => {
    const existing = readSealed(join(audioDir, track, 'chunks.json'));
    if (!logsPresent && existing) return [track, existing] as const;
    return [track, sealTrack(audioDir, track, 'crash')] as const;
  });
  const present = sealed.flatMap(([track, value]) => (value ? [[track, value] as const] : []));
  const restarts = restartTimes(audioDir);
  const stopNs = terminalStopNs(audioDir);
  const endNs = Math.max(0, ...present.map(([, value]) => value.endNs), ...restarts, stopNs ?? 0);
  // Existing sealed outcomes cannot be upgraded by a later log entry.
  const alreadySealed =
    !logsPresent &&
    present.length > 0 &&
    present.every(([track]) => existsSync(join(audioDir, track, 'chunks.json')));
  const stopped =
    present.length > 0 &&
    (alreadySealed ? present.every(([, value]) => value.endedBy === 'stop') : stopNs !== null);
  const paused = pausedSpans(audioDir, endNs);

  const sessionEvents = readLogLines<SessionEvent>(join(audioDir, 'session.log'));
  const wholeComputer = sessionEvents.some(
    ({ event, wholeComputer: value, followApp }) =>
      event === 'open' && (value === true || Boolean(followApp)),
  );
  const tracks: RecoveredAudio['tracks'] = {};
  const gaps: AudioSpan[] = paused.map((span) => ({ kind: 'paused', track: 'both', ...span }));
  const meetingFailures: { startNs: number; endNs: number }[] = [];
  let meetingFailedAt: number | null = null;
  let appStayedClosed = false;
  for (const event of sessionEvents) {
    if (event.event === 'meetingAppClosed') appStayedClosed = true;
    if (event.event === 'meetingOpened') appStayedClosed = false;
    if (event.event === 'meetingFailed') meetingFailedAt ??= event.atNs;
    if (event.event === 'meetingOpened' && meetingFailedAt !== null) {
      meetingFailures.push({ startNs: meetingFailedAt, endNs: event.atNs });
      meetingFailedAt = null;
    }
  }
  if (meetingFailedAt !== null) meetingFailures.push({ startNs: meetingFailedAt, endNs });
  for (const [track, value] of present) {
    const found = trackGaps(track, value.chunks, paused, restarts, lateStartNs);
    // A Stop explains a track that ends early, unless its sound was already lost by then.
    const lostUntilEnd =
      value.chunks.at(-1)?.closeReason === 'permission' || (track === 'meeting' && appStayedClosed);
    if (
      value.chunks.length === 0 ||
      (value.endNs < endNs - MIN_GAP_NS && (!stopped || lostUntilEnd))
    ) {
      found.push({ kind: 'audioMissing', track, startNs: value.endNs, endNs });
    }
    if (track === 'meeting' && wholeComputer) {
      for (const gap of found) {
        // A silent computer sends nothing, but a dead worker or stream's time is known to be lost.
        const workerDown = restarts.some((at) => gap.startNs <= at && at <= gap.endNs);
        const streamFailed = value.chunks.some(
          (chunk) => chunk.startNs === gap.endNs && KNOWN_LOSS_REASONS.has(chunk.openReason),
        );
        const knownLossUntilEnd =
          lostUntilEnd && gap.startNs === value.endNs && gap.endNs === endNs;
        const knownMeetingFailure =
          track === 'meeting' &&
          meetingFailures.some(
            (failure) => gap.startNs < failure.endNs && failure.startNs < gap.endNs,
          );
        if (
          gap.kind === 'audioMissing' &&
          !workerDown &&
          !streamFailed &&
          !knownLossUntilEnd &&
          !knownMeetingFailure
        ) {
          gap.kind = 'possiblyMissing';
        }
      }
    }
    const trackLevelGaps = found.flatMap((gap) => withoutPaused(gap, paused));
    const final: SealedTrack = {
      ...value,
      endedBy: stopped ? 'stop' : 'crash',
      gaps: trackLevelGaps,
    };
    writeSafely(join(audioDir, track, 'chunks.json'), Buffer.from(JSON.stringify(final, null, 2)));
    rmSync(join(audioDir, track, 'chunks.log'), { force: true });
    tracks[track] = final;
    gaps.push(...trackLevelGaps);
  }
  rmSync(join(audioDir, 'writer.lock'), { force: true });
  gaps.sort((a, b) => a.startNs - b.startNs);
  return { outcome: stopped ? 'ready' : 'recovered', endNs, tracks, gaps };
}
