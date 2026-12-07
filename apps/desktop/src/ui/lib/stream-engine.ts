import type { Backend, CallResponse, MeetingId, PlaybackPosition } from '@scrb/contracts';
import { clipSessionOpen } from './clip-session.ts';
import { parseOggOpus, webmCluster, webmInit, type OpusChunk } from './opus-webm.ts';
import { PlaybackEngine } from './playback-engine.ts';

type MediaChunk = CallResponse<'getPlaybackMedia'>['chunks'][number];

/** The parts of an audio element and a MediaSource the engine uses, so tests can supply their own. */
export interface StreamParts {
  createAudio: () => HTMLAudioElement;
  createSource: () => MediaSource;
  createUrl: (source: MediaSource) => string;
  revokeUrl: (url: string) => void;
  fetchBytes: (url: string) => Promise<Uint8Array>;
  /** The shared audio context, or null where there is none: fades then go through element volume. */
  createContext?: () => AudioContext | null;
}

interface Pipe {
  audio: HTMLAudioElement;
  source: MediaSource;
  url: string;
  buffer: SourceBuffer;
  /** Where the last chunk placed in the buffer ends, in seconds. */
  placedEnd: number;
  /** 0 to 1, on top of the user's level: a short fade hides every cut and jump. */
  gain: number;
  fade?: ReturnType<typeof setInterval>;
  /** Present when the element plays through the audio context, where fades are sample-accurate. */
  node?: GainNode;
  /** Set while a jump within the buffered audio is under way. */
  jump: object | null;
}

const SYNC_MS = 50;
/** Chunks are requested this far ahead, so a seek within it finds its audio already buffered. */
const LOOKAHEAD_MS = 10_000;
/** A short fade each side of a cut or jump; a step in the signal is heard as a click. */
const FADE_OUT_MS = 20;
const FADE_IN_MS = 20;
const FADE_STEP_MS = 2;
/** How long a jump waits for the element to finish seeking before it fades back in. */
const SEEKED_WAIT_MS = 150;
/** How long the audio context gets to resume before the fades go through element volume instead. */
const RESUME_WAIT_MS = 200;
/** Behind the playing position this much stays buffered, so a short step back needs no reload. */
const KEEP_BEHIND_S = 10;
/** Chunks this close to where the one before ended are one continuous sound. */
const CONTIGUOUS_S = 0.01;
/** The same allowances as the per-chunk engine: an element's own delay grows with the speed. */
const DRIFT_S = 0.12;
const DRIFT_PER_RATE_S = 0.1;
const JUMP_MS = 250;
const HAVE_CURRENT_DATA = 2;
const MIME = 'audio/webm; codecs="opus"';

export function streamSupported(): boolean {
  return typeof MediaSource !== 'undefined' && MediaSource.isTypeSupported(MIME);
}

let sharedContext: AudioContext | null | undefined;

const browserParts: StreamParts = {
  createContext: () => {
    if (sharedContext === undefined) {
      try {
        sharedContext = new AudioContext();
      } catch {
        sharedContext = null;
      }
    }
    return sharedContext;
  },
  createAudio: () => new Audio(),
  createSource: () => new MediaSource(),
  createUrl: (source) => URL.createObjectURL(source),
  revokeUrl: (url) => URL.revokeObjectURL(url),
  fetchBytes: async (url) => {
    const response = await fetch(url);
    // A partial answer would be a truncated chunk.
    if (response.status !== 200) throw new Error('Chunk unavailable.');
    return new Uint8Array(await response.arrayBuffer());
  },
};

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function covers(audio: HTMLAudioElement, seconds: number): boolean {
  return Array.from({ length: audio.buffered.length }, (_, i) => i).some(
    (i) => audio.buffered.start(i) <= seconds && seconds < audio.buffered.end(i),
  );
}

function whenDone(target: SourceBuffer, run: () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    target.addEventListener('updateend', () => resolve(), { once: true });
    target.addEventListener('error', () => reject(new Error('Append failed.')), { once: true });
    run();
  });
}

/**
 * Plays one meeting on the backend's clock with one continuous audio element per track, fed
 * chunk by chunk through a MediaSource. A new element for every chunk restarts the browser's
 * time-stretching at each chunk change, which leaves a short silence above 1x; one element does not.
 * If the pipeline fails, playback carries on with the per-chunk engine from where it was.
 */
export class StreamEngine {
  private pipes = new Map<string, Pipe>();
  /** Per track, the work still to do, in order; each step starts after the one before. */
  private chains = new Map<string, Promise<void>>();
  private fed = new Set<string>();
  /** Pipes still being set up, each with the call that releases what it has built so far. */
  private openings = new Set<() => void>();
  private anchor: { positionMs: number; at: number } | null = null;
  private next: number | null = null;
  private loading = false;
  private timer: ReturnType<typeof setInterval> | undefined;
  private seeking = false;
  private latest: PlaybackPosition | null = null;
  private volume = 1;
  private muted = false;
  private rate = 1;
  private turn = 0;
  private fallback: PlaybackEngine | null = null;
  private readonly off: () => void;

  constructor(
    private readonly backend: Backend,
    private readonly meetingId: MeetingId,
    private readonly onError: (message: string) => void,
    private readonly parts: StreamParts = browserParts,
    private readonly now: () => number = () => performance.now(),
  ) {
    this.off = backend.on('playbackPosition', (position) => {
      if (position.meetingId !== meetingId || this.fallback) return;
      if (clipSessionOpen() && (position.isPlaying || this.anchor === null)) return;
      this.latest = position;
      if (!this.seeking) this.follow(position);
    });
  }

  async seek(positionMs: number): Promise<void> {
    if (this.fallback) return this.fallback.seek(positionMs);
    this.seeking = true;
    try {
      await this.backend.call('seekAudio', {
        meetingId: this.meetingId,
        positionMs: Math.max(0, Math.round(positionMs)),
      });
      if (this.latest?.isPlaying) this.restart(this.latest.positionMs);
    } finally {
      this.seeking = false;
    }
    if (this.latest && !this.latest.isPlaying) this.halt();
  }

  setVolume(volume: number, muted: boolean): void {
    this.volume = Math.min(1, Math.max(0, volume));
    this.muted = muted;
    if (this.fallback) return this.fallback.setVolume(volume, muted);
    for (const pipe of this.pipes.values()) this.level(pipe);
  }

  setRate(rate: number): void {
    if (this.fallback) {
      this.rate = rate;
      return this.fallback.setRate(rate);
    }
    const position = this.clock();
    this.rate = rate;
    if (position !== null) this.anchor = { positionMs: position, at: this.now() };
    for (const { audio } of this.pipes.values()) this.applyRate(audio);
  }

  dispose(): void {
    this.off();
    this.fallback?.dispose();
    this.halt(false);
  }

  private level(pipe: Pipe): void {
    if (pipe.node) return this.glide(pipe.node, this.muted ? 0 : this.volume * pipe.gain, 0.005);
    pipe.audio.volume = this.volume * pipe.gain;
    pipe.audio.muted = this.muted;
  }

  private glide(node: GainNode, to: number, seconds: number): void {
    const now = node.context.currentTime;
    node.gain.cancelScheduledValues(now);
    node.gain.setValueAtTime(node.gain.value, now);
    node.gain.linearRampToValueAtTime(to, now + seconds);
  }

  /** Moves the pipe's fade to `to` over `ms`; a newer fade replaces it, and this one never ends. */
  private ramp(pipe: Pipe, to: number, ms: number): Promise<void> {
    clearInterval(pipe.fade);
    if (pipe.node) {
      pipe.gain = to;
      this.glide(pipe.node, this.muted ? 0 : this.volume * to, ms / 1000);
      return new Promise((resolve) => {
        pipe.fade = setTimeout(resolve, ms);
      });
    }
    const from = pipe.gain;
    const steps = Math.max(1, Math.round(ms / FADE_STEP_MS));
    return new Promise((resolve) => {
      let step = 0;
      pipe.fade = setInterval(() => {
        step += 1;
        pipe.gain = from + ((to - from) * step) / steps;
        this.level(pipe);
        if (step >= steps) {
          clearInterval(pipe.fade);
          resolve();
        }
      }, FADE_STEP_MS);
    });
  }

  private applyRate(audio: HTMLAudioElement): void {
    audio.defaultPlaybackRate = this.rate;
    audio.playbackRate = this.rate;
  }

  private follow(position: PlaybackPosition): void {
    if (!position.isPlaying) return this.halt();
    const expected = this.clock();
    if (expected === null || position.positionMs - expected > JUMP_MS) {
      this.restart(position.positionMs);
    }
  }

  private clock(): number | null {
    return this.anchor && this.anchor.positionMs + (this.now() - this.anchor.at) * this.rate;
  }

  /** Seeks the elements in place when every track already has the audio buffered. */
  private jump(positionMs: number): void {
    this.anchor = { positionMs, at: this.now() };
    this.next = positionMs;
    for (const pipe of this.pipes.values()) {
      const mine = {};
      pipe.jump = mine;
      void this.ramp(pipe, 0, FADE_OUT_MS).then(async () => {
        if (pipe.jump !== mine) return;
        const seeked = new Promise<void>((resolve) => {
          pipe.audio.addEventListener('seeked', () => resolve(), { once: true });
          setTimeout(resolve, SEEKED_WAIT_MS);
        });
        pipe.audio.currentTime = (this.clock() ?? positionMs) / 1000;
        await seeked;
        if (pipe.jump !== mine) return;
        pipe.jump = null;
        await this.ramp(pipe, 1, FADE_IN_MS);
      });
    }
    this.sync();
  }

  private restart(positionMs: number): void {
    const seconds = positionMs / 1000;
    if (
      this.anchor !== null &&
      this.pipes.size > 0 &&
      [...this.pipes.values()].every(({ audio }) => covers(audio, seconds))
    ) {
      return this.jump(positionMs);
    }
    this.clear(true);
    this.anchor = { positionMs, at: this.now() };
    this.next = positionMs;
    this.timer ??= setInterval(() => this.sync(), SYNC_MS);
    this.sync();
  }

  private halt(soft = true): void {
    this.clear(soft);
    clearInterval(this.timer);
    this.timer = undefined;
    this.anchor = null;
    this.next = null;
  }

  private clear(soft: boolean): void {
    this.turn += 1;
    // Pipes still opening are released now, not when their waits happen to end.
    for (const abort of [...this.openings]) abort();
    this.openings.clear();
    this.loading = false;
    this.fed.clear();
    this.chains.clear();
    for (const pipe of this.pipes.values()) {
      if (soft) this.retire(pipe);
      else this.close(pipe);
    }
    this.pipes.clear();
  }

  /** Fades the pipe out, so stopping or replacing it does not cut the sound mid-wave. */
  private retire(pipe: Pipe): void {
    pipe.jump = null;
    void this.ramp(pipe, 0, FADE_OUT_MS).then(() => this.close(pipe));
  }

  private close({ audio, source, url, node }: Pipe): void {
    node?.disconnect();
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    this.parts.revokeUrl(url);
    if (source.readyState === 'open') source.endOfStream();
  }

  private sync(): void {
    const positionMs = this.clock();
    if (positionMs === null) return;
    const seconds = positionMs / 1000;
    for (const { audio, jump } of this.pipes.values()) {
      const covered = jump === null && covers(audio, seconds);
      // Data that arrives after a gap or a late start is reached by moving to the clock.
      const tolerance = DRIFT_S + DRIFT_PER_RATE_S * Math.max(0, this.rate - 1);
      if (
        covered &&
        !audio.seeking &&
        audio.readyState >= HAVE_CURRENT_DATA &&
        Math.abs(audio.currentTime - seconds) > tolerance
      ) {
        audio.currentTime = seconds;
      }
    }
    if (!this.loading && this.next !== null && this.next - positionMs < LOOKAHEAD_MS) {
      void this.load(this.next);
    }
  }

  private async load(positionMs: number): Promise<void> {
    const turn = this.turn;
    this.loading = true;
    try {
      const { chunks, nextPositionMs } = await this.backend.call('getPlaybackMedia', {
        meetingId: this.meetingId,
        positionMs,
      });
      if (turn !== this.turn) return;
      this.next = nextPositionMs;
      for (const chunk of chunks) {
        if (!this.fed.has(chunk.url)) {
          this.fed.add(chunk.url);
          this.feed(chunk, turn);
        }
      }
      this.loading = false;
      this.sync();
    } catch (failure) {
      if (turn !== this.turn) return;
      this.next = null;
      this.loading = false;
      this.onError(
        failure instanceof Error ? failure.message : 'Some of the audio could not be played.',
      );
    }
  }

  private feed(chunk: MediaChunk, turn: number): void {
    // The bytes are fetched at once; only the appends wait their turn.
    const bytes = this.parts.fetchBytes(chunk.url).then(parseOggOpus);
    const before = this.chains.get(chunk.track) ?? Promise.resolve();
    const done = before
      .then(async () => {
        const opus = await bytes;
        if (turn === this.turn) await this.append(chunk, opus, turn);
      })
      .catch((failure: unknown) => {
        if (turn === this.turn) this.fail(failure);
      });
    this.chains.set(chunk.track, done);
  }

  /** Null when the turn ended while it opened. Whatever it built is released on every other exit. */
  private async open(track: string, opus: OpusChunk, turn: number): Promise<Pipe | null> {
    const audio = this.parts.createAudio();
    const context = this.parts.createContext?.() ?? null;
    let node: GainNode | undefined;
    let source: MediaSource | undefined;
    let url: string | undefined;
    let pipe: Pipe | undefined;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      node?.disconnect();
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      if (url !== undefined) this.parts.revokeUrl(url);
      if (source?.readyState === 'open') source.endOfStream();
    };
    // A new turn calls this: it releases the opening and ends the wait it is stuck in.
    let stop: () => void = () => undefined;
    const stopped = new Promise<void>((resolve) => {
      stop = () => {
        release();
        resolve();
      };
    });
    const abort = () => stop();
    this.openings.add(abort);
    // A failure before or after registration is the engine's only while this opening is current.
    audio.addEventListener('error', () => {
      if (
        turn === this.turn &&
        !released &&
        (pipe === undefined || this.pipes.get(track) === pipe)
      ) {
        this.fail(new Error('The audio element failed.'));
      }
    });
    const step = <T>(work: Promise<T>) => Promise.race([work, stopped.then(() => undefined)]);
    try {
      // The context may take a moment to start. Routing waits for it while the media source
      // opens, so the two waits overlap; the element is routed before it plays.
      const routed = context
        ? step(
            this.route(
              context,
              audio,
              () => turn === this.turn && !released,
              (made) => {
                node = made;
              },
            ),
          )
        : Promise.resolve(undefined);
      // A failure is handled where it is awaited below; this only keeps it from being unhandled.
      routed.catch(() => undefined);
      if (turn !== this.turn) return null;
      source = this.parts.createSource();
      url = this.parts.createUrl(source);
      audio.src = url;
      this.applyRate(audio);
      const opened = source;
      await step(
        new Promise<void>((resolve) =>
          opened.addEventListener('sourceopen', () => resolve(), { once: true }),
        ),
      );
      if (turn !== this.turn) return null;
      const buffer = source.addSourceBuffer(MIME);
      buffer.mode = 'segments';
      await step(whenDone(buffer, () => buffer.appendBuffer(webmInit(opus))));
      await routed;
      if (turn !== this.turn) return null;
      if (!node) {
        audio.muted = this.muted;
        audio.volume = 0;
      }
      // The speed may have changed during the waits above, which only reach registered pipes.
      this.applyRate(audio);
      pipe = { audio, source, url, buffer, placedEnd: -1, gain: 0, jump: null };
      if (node) pipe.node = node;
      this.openings.delete(abort);
      this.pipes.set(track, pipe);
      return pipe;
    } catch (failure) {
      release();
      throw failure;
    } finally {
      this.openings.delete(abort);
    }
  }

  /** Sends the element through the audio context, when that is running; undefined otherwise. */
  private async route(
    context: AudioContext,
    audio: HTMLAudioElement,
    current: () => boolean,
    adopt: (node: GainNode) => void,
  ): Promise<GainNode | undefined> {
    if (context.state !== 'running') {
      await Promise.race([context.resume().catch(() => undefined), delay(RESUME_WAIT_MS)]);
    }
    // A seek, a stop or a failed setup during the wait made this opening obsolete: connect nothing.
    if (!current() || context.state !== 'running') return undefined;
    const node = context.createGain();
    // Handed over at once, so an opening that is released meanwhile can disconnect it.
    adopt(node);
    node.gain.value = 0;
    context.createMediaElementSource(audio).connect(node);
    node.connect(context.destination);
    // The level is the node's now; the element stays at full volume.
    audio.volume = 1;
    audio.muted = false;
    return node;
  }

  private async append(chunk: MediaChunk, opus: OpusChunk, turn: number): Promise<void> {
    const existing = this.pipes.get(chunk.track);
    const pipe = existing ?? (await this.open(chunk.track, opus, turn));
    if (!pipe || turn !== this.turn) return;
    const start = chunk.startMs / 1000;
    // A chunk that follows the one before without a real gap is placed right after it.
    const at = Math.abs(start - pipe.placedEnd) <= CONTIGUOUS_S ? pipe.placedEnd : start;
    pipe.buffer.timestampOffset = at;
    await whenDone(pipe.buffer, () => pipe.buffer.appendBuffer(webmCluster(opus)));
    // A seek or stop during the append retired this pipe: it must not be played or faded in.
    if (turn !== this.turn || this.pipes.get(chunk.track) !== pipe) return;
    pipe.placedEnd = at + (opus.packets.length * 960 - opus.preSkip - opus.padding) / 48_000;
    const clock = this.clock();
    if (!existing && clock !== null) {
      // The first data of a track: begin at the clock, which has moved on while this loaded.
      pipe.audio.currentTime = clock / 1000;
      // Not awaited: play() settles only once there is data ahead of the playhead, and a seek into
      // the last moments of a chunk has none until the next chunk is appended, which waits on this.
      // The fade-in starts when playback does, so the first audible sample is never at full level.
      pipe.audio.play().then(
        () => {
          if (turn === this.turn && this.pipes.get(chunk.track) === pipe && pipe.jump === null) {
            void this.ramp(pipe, 1, FADE_IN_MS);
          }
        },
        (failure: unknown) => {
          if (turn === this.turn && (failure as Error).name !== 'AbortError') this.fail(failure);
        },
      );
    }
    const behind = pipe.audio.currentTime - KEEP_BEHIND_S;
    if (behind > 0 && pipe.buffer.buffered.length > 0 && pipe.buffer.buffered.start(0) < behind) {
      await whenDone(pipe.buffer, () => pipe.buffer.remove(0, behind));
    }
  }

  /** Hands the meeting to the per-chunk engine, from where this one was. */
  private fail(failure: unknown): void {
    if (this.fallback) return;
    const position = this.clock() ?? this.latest?.positionMs ?? 0;
    const playing = this.anchor !== null;
    console.warn('Streaming playback failed; using per-chunk playback.', failure);
    this.halt(false);
    this.off();
    const engine = new PlaybackEngine(this.backend, this.meetingId, this.onError);
    engine.setVolume(this.volume, this.muted);
    engine.setRate(this.rate);
    this.fallback = engine;
    if (playing) void engine.seek(position);
  }
}

export type AudioPlayer = Pick<PlaybackEngine, 'seek' | 'setVolume' | 'setRate' | 'dispose'>;

/** The engine the playback screens use: continuous where the browser can do it. */
export function createPlaybackEngine(
  backend: Backend,
  meetingId: MeetingId,
  onError: (message: string) => void,
): AudioPlayer {
  return streamSupported()
    ? new StreamEngine(backend, meetingId, onError)
    : new PlaybackEngine(backend, meetingId, onError);
}
