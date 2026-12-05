import type { Backend, CallResponse, MeetingId, TrackKind } from '@scrb/contracts';

type MediaChunk = CallResponse<'getPlaybackMedia'>['chunks'][number];
import { closeClipSession, openClipSession } from './clip-session.ts';
import { readPlaybackLevel } from './playback-level.ts';
import type { AudioOutput } from './playback-engine.ts';

/** Checks the audio element's own clock this often, as the shared engine does. */
const CHECK_MS = 50;
/** A safety net only, in case no clock check ever runs. */
const FALLBACK_MS = 150;
/** The longest a clip may run beyond its own length before it is ended. */
const FORCE_MS = 1500;
/** Sound is cut this close to the end, so a late check cannot leave a click or a trailing word. */
const CUT_MS = 60;
export const LEAD_IN_MS = 500;
/** A following chunk starts this early, as in the shared player, to absorb the element's start time. */
const START_EARLY_MS = 30;
/** Chunks are 5 s, so a clip of up to 10 s needs a few requests; this only stops a runaway loop. */
const MAX_BATCHES = 8;
const NOT_SAVED = /not saved yet/i;
const NO_AUDIO = 'Audio isn’t available for this passage.';

interface Active {
  audio: AudioOutput;
  startMs: number;
  endMs: number;
  /** False while the chunk waits for the one before it to reach its end. */
  started: boolean;
  stopped: boolean;
}

/** Ends any playing clip, for playback that is about to start. Safe when nothing plays. */
export function stopClipPlayback(): void {
  ClipPlayer.current?.interrupt();
}

/**
 * Plays one short time range of a meeting, stopping on the audio elements' own clock.
 * The backend only hands out audio during a playback session, so a clip opens one with
 * `seekAudio` and ends it with `pauseAudio`. Applies to one meeting at a time.
 */
/** The last `pauseAudio` a clip sent. The backend lets a pause cancel a seek still in flight, so the next clip waits for it. */
let closing: Promise<unknown> = Promise.resolve();

export class ClipPlayer {
  /** Only one clip sounds at a time, and other playback ends it (see `stopClipPlayback`). */
  static current: ClipPlayer | null = null;
  private active: Active[] = [];
  private timer: ReturnType<typeof setInterval> | undefined;
  private fallback: ReturnType<typeof setTimeout> | undefined;
  private forced: ReturnType<typeof setTimeout> | undefined;
  private turn = 0;
  private meetingId: MeetingId | null = null;
  private holdsSession = false;

  constructor(
    private readonly backend: Backend,
    /** `interrupted` is true when other playback took over, so a sequence must not go on. */
    private readonly onEnd: (error: string | null, interrupted?: boolean) => void,
    private readonly createAudio: () => AudioOutput = () => new Audio(),
  ) {}

  /** Plays [startMs - lead-in, endMs]. Resolves once playing; the end is reported to `onEnd`. */
  async play(
    meetingId: MeetingId,
    startMs: number,
    endMs: number,
    track?: TrackKind,
    /** How much sound to start before `startMs`. Previews of a voice use none. */
    leadInMs = LEAD_IN_MS,
  ): Promise<void> {
    if (ClipPlayer.current !== this) ClipPlayer.current?.interrupt();
    ClipPlayer.current = this;
    this.release();
    const turn = ++this.turn;
    const from = Math.max(0, startMs - leadInMs);
    this.meetingId = meetingId;
    if (!this.holdsSession) {
      this.holdsSession = true;
      openClipSession();
    }
    try {
      await closing;
      if (turn !== this.turn) return;
      const chunks = await this.openSession(meetingId, from, endMs, turn);
      if (chunks === null) return;
      const usable = chunks.filter(
        (chunk) =>
          chunk.endMs > from &&
          chunk.startMs < endMs &&
          (track === undefined || chunk.track === track),
      );
      if (usable.length === 0) throw new Error(NO_AUDIO);
      for (const chunk of usable) {
        const audio = this.createAudio();
        const slot: Active = {
          audio,
          startMs: chunk.startMs,
          endMs: chunk.endMs,
          started: chunk.startMs <= from + START_EARLY_MS,
          stopped: false,
        };
        audio.preload = 'auto';
        const level = readPlaybackLevel();
        audio.volume = level.volume;
        audio.muted = level.muted;
        audio.addEventListener('timeupdate', () => this.check(turn, endMs));
        audio.addEventListener('ended', () => {
          slot.stopped = true;
          this.check(turn, endMs);
        });
        audio.addEventListener('error', () => {
          slot.stopped = true;
          this.check(turn, endMs);
        });
        audio.src = chunk.url;
        this.active.push(slot);
        if (slot.started) this.startSlot(slot, from, endMs, turn);
      }
      this.timer = setInterval(() => this.check(turn, endMs), CHECK_MS);
      this.fallback = setTimeout(() => this.check(turn, endMs), endMs - from + FALLBACK_MS);
      // The range cannot take longer than its length to play, so a clip still going well past
      // that has a chunk that never reported its end.
      this.forced = setTimeout(
        () => {
          if (turn === this.turn) this.finish(null);
        },
        endMs - from + FORCE_MS,
      );
    } catch (failure) {
      if (turn !== this.turn) return;
      this.finish(failure instanceof Error ? failure.message : NO_AUDIO);
    }
  }

  /**
   * Starts the backend session and lists the chunks of the range. A seek that another playback
   * call overtook leaves no session, and the next request says the audio is not saved yet; the
   * session is then opened once more instead of failing a clip that is perfectly playable.
   * Returns null when this play was superseded meanwhile.
   */
  private async openSession(
    meetingId: MeetingId,
    from: number,
    endMs: number,
    turn: number,
  ): Promise<MediaChunk[] | null> {
    for (let attempt = 0; ; attempt++) {
      try {
        await this.backend.call('seekAudio', { meetingId, positionMs: Math.round(from) });
        if (turn !== this.turn) return null;
        const chunks: MediaChunk[] = [];
        let at: number | null = Math.round(from);
        // One request returns only the chunks at a position; a clip may run past them.
        for (let batch = 0; at !== null && at < endMs && batch < MAX_BATCHES; batch++) {
          const media: CallResponse<'getPlaybackMedia'> = await this.backend.call(
            'getPlaybackMedia',
            { meetingId, positionMs: at },
          );
          if (turn !== this.turn) return null;
          for (const chunk of media.chunks) {
            if (!chunks.some((known) => known.url === chunk.url)) chunks.push(chunk);
          }
          at = media.nextPositionMs;
        }
        return chunks;
      } catch (failure) {
        if (turn !== this.turn) return null;
        if (attempt > 0 || !(failure instanceof Error) || !NOT_SAVED.test(failure.message)) {
          throw failure;
        }
      }
    }
  }

  /** Another playback took over: stop and tell the owner of this player. */
  interrupt(): void {
    if (this.meetingId === null) return;
    this.stop();
    this.onEnd(null, true);
  }

  /** Stops at once and ends the backend session. Safe to call when nothing plays. */
  stop(): void {
    this.turn += 1;
    this.release();
    this.endSession();
  }

  private startSlot(slot: Active, from: number, endMs: number, turn: number): void {
    slot.started = true;
    const { audio } = slot;
    const offset = Math.max(0, from - slot.startMs) / 1000;
    if (offset > 0) audio.currentTime = offset;
    audio.play().catch((failure: unknown) => {
      if ((failure as Error).name !== 'AbortError') {
        slot.stopped = true;
        this.check(turn, endMs);
      }
    });
  }

  /** Where the clip has got to, on the audio elements' own clocks. */
  private position(): number {
    let at = 0;
    for (const slot of this.active) {
      if (!slot.started) continue;
      const here = slot.stopped ? slot.endMs : slot.audio.currentTime * 1000 + slot.startMs;
      at = Math.max(at, here);
    }
    return at;
  }

  private check(turn: number, endMs: number): void {
    if (turn !== this.turn || this.active.length === 0) return;
    const at = this.position();
    // A chunk also starts when nothing before it is still sounding: the audio has a gap there.
    const sounding = this.active.some((slot) => slot.started && !slot.stopped);
    for (const slot of this.active) {
      if (slot.started || slot.stopped) continue;
      if (!sounding || at >= slot.startMs - START_EARLY_MS) this.startSlot(slot, at, endMs, turn);
    }
    for (const { audio, startMs, started } of this.active) {
      if (started && audio.currentTime * 1000 + startMs >= endMs - CUT_MS) audio.volume = 0;
    }
    const over = this.active.every(
      ({ audio, startMs, started, stopped }) =>
        stopped || (started && audio.currentTime * 1000 + startMs >= endMs),
    );
    if (over) this.finish(null);
  }

  private finish(error: string | null): void {
    this.turn += 1;
    this.release();
    this.endSession();
    this.onEnd(error);
  }

  private release(): void {
    clearInterval(this.timer);
    clearTimeout(this.fallback);
    clearTimeout(this.forced);
    this.timer = undefined;
    this.fallback = undefined;
    this.forced = undefined;
    for (const { audio } of this.active) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    this.active = [];
  }

  private endSession(): void {
    if (ClipPlayer.current === this) ClipPlayer.current = null;
    const meetingId = this.meetingId;
    this.meetingId = null;
    if (!this.holdsSession) return;
    this.holdsSession = false;
    // Held until the backend has answered, so its closing position event is not the shared player's.
    const closed = meetingId
      ? this.backend.call('pauseAudio', { meetingId }).catch(() => undefined)
      : Promise.resolve();
    closing = closed;
    void closed.finally(closeClipSession);
  }
}
