import { clipSessionOpen } from './clip-session.ts';
import type { Backend, CallResponse, MeetingId, PlaybackPosition } from '@scrb/contracts';

type MediaChunk = CallResponse<'getPlaybackMedia'>['chunks'][number];

/** The parts of an audio element the engine uses, so tests can supply their own. */
export type AudioOutput = Pick<
  HTMLAudioElement,
  | 'addEventListener'
  | 'currentTime'
  | 'load'
  | 'muted'
  | 'defaultPlaybackRate'
  | 'duration'
  | 'pause'
  | 'playbackRate'
  | 'paused'
  | 'play'
  | 'preload'
  | 'readyState'
  | 'removeAttribute'
  | 'seeking'
  | 'src'
  | 'volume'
>;

interface Slot {
  chunk: MediaChunk;
  audio: AudioOutput;
  started: boolean;
  ended: boolean;
  /** When the chunk before it ends, as seen when this one first waited for it (engine clock). */
  startAt?: number;
}

const SYNC_MS = 50;
/** URLs are requested this far ahead, so the next chunk is buffered when its turn comes. */
const LOOKAHEAD_MS = 2000;
/** Starting this early absorbs the time a media element takes to produce sound. */
const START_EARLY_MS = 30;
/**
 * Above this an element is moved back to the clock, which also keeps the tracks together.
 * An element's own start lag grows with the speed, so the allowance grows too: a seek is audible
 * as a click, and a lag that is not allowed for makes every sync seek again.
 */
const DRIFT_S = 0.12;
const DRIFT_PER_RATE_S = 0.1;
/**
 * A chunk's sound trails the clock by the output delay, which is longer in media time at higher
 * speeds (73 ms of media at 1x, 160 ms at 2x, measured). Chunks are only seconds long, so releasing
 * one the moment the clock reaches its end cut that tail off at every chunk change, and the next
 * chunk, started on the clock, played over what was left. A chunk now gets this long per unit of
 * speed to play out and report `ended`, and the next one follows it instead of the clock.
 */
const TAIL_GRACE_PER_RATE_MS = 200;
/** Chunks of a track this close together are one continuous sound. */
const CONTIGUOUS_MS = 50;
/** A position this far ahead of the local clock is the backend skipping a gap. */
const JUMP_MS = 250;
const HAVE_CURRENT_DATA = 2;
const FAILED = 'Some of the audio could not be played.';

/** Plays one meeting's sealed chunks on the backend's clock, one element per chunk and track. */
export class PlaybackEngine {
  private slots: Slot[] = [];
  private anchor: { positionMs: number; at: number } | null = null;
  private next: number | null = null;
  private loading = false;
  private timer: ReturnType<typeof setInterval> | undefined;
  /** Wakes the sync for the moment a playing chunk ends, which the sync interval is too coarse to hit. */
  private handoff: ReturnType<typeof setTimeout> | undefined;
  /** Where each track's last finished chunk ended, so the next one continues from there. */
  private finished = new Map<string, number>();
  /** Set while a seek is out: older ticks may still arrive and must not move the clock. */
  private seeking = false;
  private latest: PlaybackPosition | null = null;
  private volume = 1;
  private muted = false;
  private rate = 1;
  /** Bumped by every restart, so a slower earlier grant is dropped. */
  private turn = 0;
  private readonly off: () => void;

  constructor(
    private readonly backend: Backend,
    private readonly meetingId: MeetingId,
    private readonly onError: (message: string) => void,
    private readonly createAudio: () => AudioOutput = () => new Audio(),
    private readonly now: () => number = () => performance.now(),
  ) {
    this.off = backend.on('playbackPosition', (position) => {
      if (position.meetingId !== meetingId) return;
      // A clip borrows the backend session: its events are not this meeting's playing, but a
      // pause that reaches playing audio still stops it.
      if (clipSessionOpen() && (position.isPlaying || this.anchor === null)) return;
      this.latest = position;
      if (!this.seeking) this.follow(position);
    });
  }

  /** The seek's own position event arrives before its reply, so it is the last one seen. */
  async seek(positionMs: number): Promise<void> {
    this.seeking = true;
    try {
      // The contract takes whole milliseconds; word times from the live transcript can be fractional.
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

  /** The app's own level for every element, new ones included; the system volume is untouched. */
  setVolume(volume: number, muted: boolean): void {
    this.volume = Math.min(1, Math.max(0, volume));
    this.muted = muted;
    for (const { audio } of this.slots) this.applyVolume(audio);
  }

  /** Speeds up or slows every element and the local clock together, without moving the position. */
  setRate(rate: number): void {
    const position = this.clock();
    this.rate = rate;
    if (position !== null) this.anchor = { positionMs: position, at: this.now() };
    for (const { audio } of this.slots) audio.playbackRate = rate;
    this.sync();
  }

  private applyVolume(audio: AudioOutput): void {
    audio.volume = this.volume;
    audio.muted = this.muted;
  }

  dispose(): void {
    this.off();
    this.halt();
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

  private restart(positionMs: number): void {
    this.clear();
    this.anchor = { positionMs, at: this.now() };
    this.next = positionMs;
    this.timer ??= setInterval(() => this.sync(), SYNC_MS);
    this.sync();
  }

  private halt(): void {
    this.clear();
    clearInterval(this.timer);
    clearTimeout(this.handoff);
    this.timer = undefined;
    this.anchor = null;
    this.next = null;
  }

  private clear(): void {
    this.turn += 1;
    this.loading = false;
    this.finished.clear();
    for (const slot of this.slots) this.release(slot);
    this.slots = [];
  }

  private release({ audio }: Slot): void {
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
  }

  private sync(): void {
    const positionMs = this.clock();
    if (positionMs === null) return;
    this.slots = this.slots.filter((slot) => {
      const done =
        slot.ended || positionMs >= slot.chunk.endMs + TAIL_GRACE_PER_RATE_MS * this.rate;
      if (done) {
        this.finished.set(slot.chunk.track, slot.chunk.endMs);
        this.release(slot);
      }
      return !done;
    });
    for (const slot of this.slots) this.place(slot, positionMs);
    if (!this.loading && this.next !== null && this.next - positionMs < LOOKAHEAD_MS) {
      void this.load(this.next);
    }
  }

  private place(slot: Slot, positionMs: number): void {
    const { audio, chunk } = slot;
    if (positionMs < chunk.startMs - START_EARLY_MS) return;
    // Past its end the element only plays out its tail, and moving it would cut that off.
    if (positionMs >= chunk.endMs) return;
    const offset = Math.max(0, positionMs - chunk.startMs) / 1000;
    if (!slot.started) {
      // The chunk before this one is still behind the clock by its output delay, so starting on the
      // clock would play the two over each other and skip the start of this one. Follow its progress.
      const before = this.slots.find(
        ({ chunk: c, started }) => started && c.track === chunk.track && c.startMs < chunk.startMs,
      );
      if (before && !before.ended) {
        const remainingMs = ((before.audio.duration - before.audio.currentTime) * 1000) / this.rate;
        // Worked out again on every pass, so a speed change or a stalled predecessor moves it.
        slot.startAt = this.now() + remainingMs - START_EARLY_MS;
        const wait = slot.startAt - this.now();
        if (wait > 0) {
          clearTimeout(this.handoff);
          this.handoff = setTimeout(() => this.sync(), wait);
          return;
        }
      }
      const previousEnd = before?.chunk.endMs ?? this.finished.get(chunk.track);
      const continues = previousEnd !== undefined && chunk.startMs - previousEnd <= CONTIGUOUS_MS;
      // A continuing chunk starts at its beginning, or past an overlap with the one before.
      const start = continues ? Math.max(0, previousEnd - chunk.startMs) / 1000 : offset;
      slot.started = true;
      if (start > 0) audio.currentTime = start;
      audio.play().catch((failure: unknown) => {
        // A pause or a new seek interrupts a pending play; that is not a failure.
        if ((failure as Error).name !== 'AbortError') this.fail(slot);
      });
    } else if (
      !audio.paused &&
      !audio.seeking &&
      audio.readyState >= HAVE_CURRENT_DATA &&
      Math.abs(audio.currentTime - offset) > DRIFT_S + DRIFT_PER_RATE_S * Math.max(0, this.rate - 1)
    ) {
      audio.currentTime = offset;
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
        if (!this.slots.some((slot) => slot.chunk.url === chunk.url)) this.add(chunk);
      }
      this.loading = false;
      this.sync();
    } catch (failure) {
      if (turn !== this.turn) return;
      this.next = null;
      this.loading = false;
      this.onError(failure instanceof Error ? failure.message : FAILED);
    }
  }

  private add(chunk: MediaChunk): void {
    const audio = this.createAudio();
    const slot: Slot = { chunk, audio, started: false, ended: false };
    audio.preload = 'auto';
    this.applyVolume(audio);
    audio.addEventListener('ended', () => {
      slot.ended = true;
      this.sync();
    });
    audio.addEventListener('error', () => this.fail(slot));
    audio.src = chunk.url;
    // Assigning `src` runs the load algorithm, which resets the speed to the default.
    audio.defaultPlaybackRate = this.rate;
    audio.playbackRate = this.rate;
    this.slots.push(slot);
  }

  /** One unreadable chunk loses only its own sound: the clock and the other track carry on. */
  private fail(slot: Slot): void {
    if (!this.slots.includes(slot)) return;
    slot.ended = true;
    this.onError(FAILED);
  }
}
