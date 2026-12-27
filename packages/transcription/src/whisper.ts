import { existsSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { pcmToWav } from './audio.js';
import type { ToolPaths } from './config.js';
import { WorkerFailed, WorkerProcess, runToCompletion, type WorkerExit } from './worker.js';

/** Graphics-card builds that failed since the app started; the processor build is used instead. */
const failedGpuBuilds = new Set<string>();

/**
 * The graphics-card build shipped beside a whisper tool (`whisper-cli-gpu.exe`), if there is one.
 * It is a separate file because it cannot even start on a PC without a Vulkan driver.
 */
export function gpuBuildOf(tool: string): string | undefined {
  const gpu = tool.replace(/(\.exe)?$/i, '-gpu$1');
  return existsSync(gpu) ? gpu : undefined;
}

function gpuFailed(tool: string, reason: unknown): void {
  failedGpuBuilds.add(tool);
  const exit = reason instanceof WorkerFailed ? ` (exit ${reason.exit.code})` : '';
  console.warn(`graphics processing failed${exit}; using the processor until Scribe restarts`);
}

export interface WhisperWord {
  text: string;
  startMs: number;
  endMs: number;
  confidence: number;
}

export interface WholeFileOptions {
  model: string;
  vadModel: string;
  threads?: number;
  language?: string;
  useGpu?: boolean;
  /** Vocabulary hint; only takes effect with a non-zero `-mc` (see `HINTED_MAX_CONTEXT`). */
  prompt?: string;
  signal?: AbortSignal;
  onFraction?: (fraction: number) => void;
}

/**
 * Text context allowed when a vocabulary hint is set.  With `-mc 0` whisper.cpp
 * drops the prompt, so the hint did nothing; 128 was measured on AMI
 * (docs/gates/vocab-mc-test-results-20261112.md: inconclusive, one meeting).
 * Set to 0 to make hints inert again.
 */
export const HINTED_MAX_CONTEXT = 128;

/**
 * The proven final-pass settings: Silero VAD segments and no text conditioning
 * (`-mc 0`) when there is no hint; its original reason ("turbo loops or skips")
 * is unverified, so it stays for hint-less runs.  `-ml 1 -sow` gives one result
 * per word because only segment times are mapped back through the VAD; token
 * times in the JSON stay in VAD-trimmed time.  `-np` must stay off: it also hides the VAD
 * lines that `parseVadPiece` reads.
 */
export function wholeFileArgs(wavPath: string, outBase: string, o: WholeFileOptions): string[] {
  const args = [
    '-m',
    o.model,
    '-f',
    wavPath,
    '-t',
    String(o.threads ?? 4),
    '-l',
    o.language ?? 'en',
    '--vad',
    '--vad-model',
    o.vadModel,
    '-mc',
    String(o.prompt ? HINTED_MAX_CONTEXT : 0),
    '-ml',
    '1',
    '-sow',
    '-ojf',
    '-of',
    outBase,
    '-pp',
  ];
  if (o.useGpu === false) args.push('-ng');
  if (o.prompt) args.push('--prompt', o.prompt, '--carry-initial-prompt');
  return args;
}

interface RawJson {
  transcription?: {
    offsets?: { from?: number; to?: number };
    text?: string;
    tokens?: { text?: string; p?: number }[];
  }[];
}

/** Silence whisper.cpp puts between two stretches of speech, and its shortest word. */
const VAD_SILENCE_MS = 100;
const MIN_WORD_MS = 100;

/** Sound tags such as [BLANK_AUDIO] are not spoken words. */
const SOUND_TAG = /^[[(].*[\])]$/;

export function parseWords(json: string): WhisperWord[] {
  const raw = JSON.parse(json) as RawJson;
  const words: WhisperWord[] = [];
  for (const seg of raw.transcription ?? []) {
    const text = (seg.text ?? '').trim();
    if (!text || SOUND_TAG.test(text)) continue;
    const spoken = (seg.tokens ?? []).filter((t) => t.text && !t.text.startsWith('[_'));
    const confidence = spoken.length
      ? spoken.reduce((sum, t) => sum + (t.p ?? 0), 0) / spoken.length
      : 0;
    words.push({
      text,
      startMs: seg.offsets?.from ?? 0,
      endMs: seg.offsets?.to ?? 0,
      confidence: Math.round(confidence * 1000) / 1000,
    });
  }
  return words;
}

/** One stretch of speech whisper.cpp kept, in file time and in the silence-trimmed time it decodes. */
export interface VadPiece {
  startMs: number;
  endMs: number;
  trimmedStartMs: number;
  trimmedEndMs: number;
}

const VAD_PIECE =
  /vad_segment_info: orig_start: ([\d.]+), orig_end: ([\d.]+), vad_start: ([\d.]+), vad_end: ([\d.]+)/;

export function parseVadPiece(line: string): VadPiece | null {
  const m = VAD_PIECE.exec(line);
  if (!m) return null;
  const ms = (i: number): number => Math.round(Number(m[i]) * 1000);
  return { startMs: ms(1), endMs: ms(2), trimmedStartMs: ms(3), trimmedEndMs: ms(4) };
}

/**
 * Moves words out of the silences whisper.cpp skipped.  It decodes with each silence cut to about
 * 200 ms and then stretches times inside that cut over the whole silence, so a word timed 50 ms
 * early can land many seconds early.  Each word is timed from the speech its middle belongs to
 * instead; the middle past the end of one stretch means it belongs to the next.
 */
export function unstretchSilences(words: WhisperWord[], pieces: VadPiece[]): WhisperWord[] {
  if (pieces.length < 2) return words;
  const lastStartingBy = (value: number, key: 'startMs' | 'trimmedStartMs'): number => {
    let lo = 0;
    let hi = pieces.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pieces[mid]![key] <= value) lo = mid + 1;
      else hi = mid;
    }
    return Math.max(0, lo - 1);
  };
  const toTrimmed = (ms: number): number => {
    const i = lastStartingBy(ms, 'startMs');
    const p = pieces[i]!;
    const next = pieces[i + 1];
    if (ms <= p.endMs || !next || next.startMs <= p.endMs) return p.trimmedStartMs + ms - p.startMs;
    const share = (ms - p.endMs) / (next.startMs - p.endMs);
    // The silence itself is the last part of the cut; whisper.cpp keeps a little audio before it.
    const cutStart = Math.max(p.trimmedEndMs, next.trimmedStartMs - VAD_SILENCE_MS);
    return cutStart + share * (next.trimmedStartMs - cutStart);
  };
  return words.map((w) => {
    const start = toTrimmed(w.startMs);
    const end = Math.max(start, toTrimmed(w.endMs));
    const middle = (start + end) / 2;
    let i = lastStartingBy(middle, 'trimmedStartMs');
    if (middle >= pieces[i]!.trimmedEndMs && i + 1 < pieces.length) i++;
    const p = pieces[i]!;
    const from = pieces[i - 1]?.endMs ?? 0;
    const to = pieces[i + 1]?.startMs ?? Infinity;
    const toFile = (ms: number): number =>
      Math.round(Math.min(to, Math.max(from, p.startMs + ms - p.trimmedStartMs)));
    const startMs = toFile(start);
    return { ...w, startMs, endMs: Math.max(startMs + MIN_WORD_MS, toFile(end)) };
  });
}

/**
 * Without text context the model sometimes writes a whole track in one flat style: no sentence
 * endings and almost no capitals (measured: 0 to 6 sentence ends per 1000 words, against 21 to
 * 130 in every normal track).  The same audio can come out either way when only the device
 * (graphics card or processor) differs.
 */
const FLAT_MIN_WORDS = 200;
const FLAT_MAX_ENDS_PER_WORD = 0.01;
const SENTENCE_END = /[.?!]["')\]]*$/;

/**
 * A neutral punctuated line used only to re-decode a flat track.  It names no vocabulary and is
 * not used for tracks that came out normally, because carrying text context cost accuracy in
 * a measured sample (AMI, 10 minutes: word error 24.4% to 27.8%).
 */
export const STYLE_PROMPT = "Hello, everyone. Thanks for joining the meeting. Let's get started.";

const sentenceEnds = (words: WhisperWord[]): number =>
  words.reduce((n, w) => n + (SENTENCE_END.test(w.text) ? 1 : 0), 0);

/** Whisper's default is English, so an unset language counts. */
export const isEnglish = (language: string | undefined): boolean =>
  language === undefined || /^en([-_]|$)/i.test(language);

export function isFlat(words: WhisperWord[]): boolean {
  return (
    words.length >= FLAT_MIN_WORDS && sentenceEnds(words) / words.length < FLAT_MAX_ENDS_PER_WORD
  );
}

/**
 * Runs `decode`, and when a decode comes out flat, runs it once more with the style prompt and
 * keeps whichever result has more sentence endings.  `mayRetry` is false when the caller already
 * passes a hint, or the language is not English (the prompt is English).  A failed retry keeps the
 * first result; a caller abort still stops everything.
 */
export async function decodeWithoutFlatStyle(
  decode: (prompt?: string) => Promise<WhisperWord[]>,
  mayRetry: boolean,
  signal?: AbortSignal,
): Promise<WhisperWord[]> {
  const first = await decode();
  if (!mayRetry || !isFlat(first)) return first;
  let second: WhisperWord[];
  try {
    second = await decode(STYLE_PROMPT);
  } catch (failure) {
    if (signal?.aborted) throw failure;
    return first;
  }
  return sentenceEnds(second) > sentenceEnds(first) ? second : first;
}

export async function transcribeWholeFile(
  tools: ToolPaths,
  wavPath: string,
  workDir: string,
  options: WholeFileOptions,
): Promise<WhisperWord[]> {
  let top = 0;
  // A second decode restarts at zero; the caller only ever sees progress move forward.
  const onFraction = (f: number): void => {
    if (f > top) {
      top = f;
      options.onFraction?.(f);
    }
  };
  return decodeWithoutFlatStyle(
    (prompt) =>
      decodeOnce(tools, wavPath, workDir, {
        ...options,
        onFraction,
        ...(prompt ? { prompt } : {}),
      }),
    !options.prompt && isEnglish(options.language),
    options.signal,
  );
}

/** One decode, on the graphics card where possible; any failure there is repeated on the processor. */
async function decodeOnce(
  tools: ToolPaths,
  wavPath: string,
  workDir: string,
  options: WholeFileOptions,
): Promise<WhisperWord[]> {
  const gpu = options.useGpu === false ? undefined : gpuBuildOf(tools.whisperCli);
  if (!gpu) return runCli(tools.whisperCli, wavPath, workDir, options);
  let failure: unknown;
  if (!failedGpuBuilds.has(gpu)) {
    try {
      return await runCli(gpu, wavPath, workDir, options);
    } catch (error) {
      options.signal?.throwIfAborted();
      failure = error;
    }
  }
  const words = await runCli(tools.whisperCli, wavPath, workDir, { ...options, useGpu: false });
  // Only now: had the processor failed too, the graphics card would not be to blame.
  if (failure !== undefined) gpuFailed(gpu, failure);
  return words;
}

async function runCli(
  command: string,
  wavPath: string,
  workDir: string,
  options: WholeFileOptions,
): Promise<WhisperWord[]> {
  const outBase = join(workDir, 'whisper-out');
  const pieces: VadPiece[] = [];
  const worker = new WorkerProcess({
    name: 'whisper-cli',
    command,
    args: wholeFileArgs(wavPath, outBase, options),
    ...(options.signal ? { signal: options.signal } : {}),
    onStderrLine: (line) => {
      const m = /progress =\s*(\d+)%/.exec(line);
      if (m) options.onFraction?.(Number(m[1]) / 100);
      const piece = parseVadPiece(line);
      if (piece) pieces.push(piece);
    },
  });
  worker.stdout.resume();
  const exit = await worker.done;
  if (exit.code !== 0) throw new WorkerFailed('whisper-cli', exit);
  const path = `${outBase}.json`;
  const words = parseWords(await readFile(path, 'utf8'));
  await rm(path, { force: true });
  return unstretchSilences(words, pieces);
}

export interface VadSpan {
  startMs: number;
  endMs: number;
}

export function parseVadSegments(output: string): VadSpan[] {
  const out: VadSpan[] = [];
  for (const m of output.matchAll(/start = ([\d.]+), end = ([\d.]+)/g)) {
    // whisper-vad-speech-segments reports centiseconds.
    out.push({ startMs: Number(m[1]) * 10, endMs: Number(m[2]) * 10 });
  }
  return out;
}

/** Runs Silero VAD on a WAV; 300 ms silence split as in the Phase 0 runs. */
export async function detectSpeech(
  tools: ToolPaths,
  vadModel: string,
  wavPath: string,
  signal?: AbortSignal,
  maxStdoutBytes?: number,
): Promise<VadSpan[]> {
  const out = await runToCompletion({
    name: 'whisper-vad',
    command: tools.whisperVad,
    args: ['-f', wavPath, '-vm', vadModel, '-vsd', '300', '-t', '1'],
    ...(signal ? { signal } : {}),
    ...(maxStdoutBytes === undefined ? {} : { maxStdoutBytes }),
  });
  return parseVadSegments(out);
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const address = s.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      s.close(() => resolve(port));
    });
  });
}

export interface LiveWhisperOptions {
  model: string;
  threads?: number;
  language?: string;
  useGpu?: boolean;
  /** 768 on CPU-only machines, where full context cannot keep up. */
  audioContext?: number;
  startTimeoutMs?: number;
  signal?: AbortSignal;
}

const GPU_WARM_UP_MS = 40_000;

/** whisper-server on loopback: one model kept loaded for short live segments. */
export class LiveWhisper {
  private constructor(
    private readonly worker: WorkerProcess,
    private readonly port: number,
    private readonly gpu: string | undefined,
  ) {}

  /** Starts on the graphics card where possible, otherwise on the processor. */
  static async start(tools: ToolPaths, o: LiveWhisperOptions): Promise<LiveWhisper> {
    const gpu = o.useGpu === false ? undefined : gpuBuildOf(tools.whisperServer);
    if (!gpu) return LiveWhisper.launch(tools.whisperServer, o);
    let failure: unknown;
    if (!failedGpuBuilds.has(gpu)) {
      try {
        const live = await LiveWhisper.launch(gpu, o, gpu);
        // The first request on a card compiles its programs (over 20 s the first time). Doing
        // that here keeps it from counting against a segment's time limit.
        try {
          const limit = AbortSignal.timeout(GPU_WARM_UP_MS);
          await live.transcribe(
            new Int16Array(16_000),
            o.signal ? AbortSignal.any([o.signal, limit]) : limit,
          );
        } catch (error) {
          live.kill();
          await live.exited;
          throw error;
        }
        // A crash in mid-meeting: the restart that follows then uses the processor.
        void live.exited.then((exit) => {
          if (exit.code !== null && exit.code !== 0) gpuFailed(gpu, exit.code);
        });
        return live;
      } catch (error) {
        o.signal?.throwIfAborted();
        failure = error;
      }
    }
    const live = await LiveWhisper.launch(tools.whisperServer, { ...o, useGpu: false });
    if (failure !== undefined) gpuFailed(gpu, failure);
    return live;
  }

  private static async launch(
    command: string,
    o: LiveWhisperOptions,
    gpu?: string,
  ): Promise<LiveWhisper> {
    const port = await freePort();
    const args = [
      '-m',
      o.model,
      '--host',
      '127.0.0.1',
      '--port',
      String(port),
      '-t',
      String(o.threads ?? 4),
      '-l',
      o.language ?? 'en',
      '-mc',
      '0',
      '-nt',
    ];
    if (o.audioContext) args.push('-ac', String(o.audioContext));
    if (o.useGpu === false) args.push('-ng');
    const worker = new WorkerProcess({
      name: 'whisper-server',
      command,
      args,
      ...(o.signal ? { signal: o.signal } : {}),
    });
    worker.stdout.resume();
    const live = new LiveWhisper(worker, port, gpu);
    try {
      await live.waitReady(o.startTimeoutMs ?? 60_000, o.signal);
    } catch (error) {
      worker.kill();
      await worker.done;
      throw error;
    }
    return live;
  }

  get exited(): Promise<WorkerExit> {
    return this.worker.done;
  }

  get portNumber(): number {
    return this.port;
  }

  get pid(): number | undefined {
    return this.worker.pid;
  }

  get onGpu(): boolean {
    return this.gpu !== undefined;
  }

  /** For a failed request made outside this class: no later start uses this build. */
  markGpuFailed(): void {
    if (this.gpu) gpuFailed(this.gpu, undefined);
  }

  private async waitReady(timeoutMs: number, signal?: AbortSignal): Promise<void> {
    let exit: WorkerExit | undefined;
    void this.worker.done.then((e) => (exit = e));
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      signal?.throwIfAborted();
      if (exit) throw new WorkerFailed('whisper-server', exit);
      try {
        const res = await fetch(`http://127.0.0.1:${this.port}/health`, {
          signal: signal
            ? AbortSignal.any([signal, AbortSignal.timeout(1000)])
            : AbortSignal.timeout(1000),
        });
        if (res.ok) return;
      } catch {
        // Not listening yet.
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    this.worker.kill();
    throw new WorkerFailed('whisper-server', await this.worker.done);
  }

  async transcribe(samples: Int16Array, signal?: AbortSignal): Promise<string> {
    const form = new FormData();
    form.set(
      'file',
      new Blob([new Uint8Array(pcmToWav(samples))], { type: 'audio/wav' }),
      'segment.wav',
    );
    form.set('response_format', 'json');
    const res = await fetch(`http://127.0.0.1:${this.port}/inference`, {
      method: 'POST',
      body: form,
      ...(signal ? { signal } : {}),
    });
    if (!res.ok) {
      // Running out of graphics memory leaves the server up; a restart must not repeat it.
      if (this.gpu) gpuFailed(this.gpu, res.status);
      throw new Error(`whisper-server returned ${res.status}`);
    }
    const body = (await res.json()) as { text?: string };
    return (body.text ?? '').trim();
  }

  kill(): void {
    this.worker.kill();
  }
}

interface TimedResponse {
  text?: string;
  segments?: { words?: { word: string; start: number; end: number; probability: number }[] }[];
}

/** The pinned server calls token pieces "words"; join pieces, never invent timing from text. */
export function parseLiveWords(body: TimedResponse): WhisperWord[] {
  const words: WhisperWord[] = [];
  for (const segment of body.segments ?? []) {
    let pending: WhisperWord | undefined;
    const flush = (): void => {
      if (pending && !SOUND_TAG.test(pending.text)) words.push(pending);
      pending = undefined;
    };
    for (const token of segment.words ?? []) {
      const text = token.word?.trim();
      if (!text) continue;
      if (
        /\s/u.test(text) ||
        ![token.start, token.end, token.probability].every(Number.isFinite) ||
        token.start < 0 ||
        token.end < token.start ||
        token.probability < 0 ||
        token.probability > 1
      ) {
        throw new Error('Invalid live word timing');
      }
      if (/^\s/u.test(token.word)) flush();
      const startMs = Math.round(token.start * 1000);
      const endMs = Math.round(token.end * 1000);
      if (pending) {
        pending.text += text;
        pending.endMs = Math.max(pending.endMs, endMs);
        pending.confidence = Math.min(pending.confidence, token.probability);
      } else pending = { text, startMs, endMs, confidence: token.probability };
    }
    flush();
  }
  if (body.text?.trim() && !SOUND_TAG.test(body.text.trim()) && !words.length) {
    throw new Error('Live model supplied no word timestamps');
  }
  return words;
}

/** The server answered with an error, so it is still running and would be used again. */
export class LiveInferenceError extends Error {
  constructor(readonly status: number) {
    super(`Live inference failed (${status})`);
    this.name = 'LiveInferenceError';
  }
}

/** Requests timing explicitly, overriding the legacy text-only server's -nt flag. */
export async function requestLiveWords(
  port: number,
  samples: Int16Array,
  signal?: AbortSignal,
): Promise<WhisperWord[]> {
  const form = new FormData();
  form.set(
    'file',
    new Blob([new Uint8Array(pcmToWav(samples))], { type: 'audio/wav' }),
    'live.wav',
  );
  form.set('response_format', 'verbose_json');
  form.set('no_timestamps', 'false');
  form.set('token_timestamps', 'true');
  form.set('split_on_word', 'true');
  form.set('max_len', '1');
  form.set('no_language_probabilities', 'true');
  const response = await fetch(`http://127.0.0.1:${port}/inference`, {
    method: 'POST',
    body: form,
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) throw new LiveInferenceError(response.status);
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Live inference returned no body');
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.length;
    if (bytes > 128 * 1024) {
      await reader.cancel();
      throw new Error('Live inference output limit exceeded');
    }
    chunks.push(value);
  }
  return parseLiveWords(JSON.parse(Buffer.concat(chunks).toString('utf8')) as TimedResponse);
}
