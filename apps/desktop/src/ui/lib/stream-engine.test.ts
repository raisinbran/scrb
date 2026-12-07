import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Backend, PlaybackPosition } from '@scrb/contracts';
import { StreamEngine, type StreamParts } from './stream-engine.ts';

class FakeBuffer extends EventTarget {
  mode = '';
  timestampOffset = 0;
  appended: { at: number; bytes: number }[] = [];
  buffered = { length: 0, start: () => 0, end: () => 0 };
  static withhold = false;
  appendBuffer(data: Uint8Array) {
    this.appended.push({ at: this.timestampOffset, bytes: data.length });
    if (FakeBuffer.withhold) return;
    queueMicrotask(() => this.dispatchEvent(new Event('updateend')));
  }
  remove() {
    queueMicrotask(() => this.dispatchEvent(new Event('updateend')));
  }
}

class FakeSource extends EventTarget {
  readyState = 'open';
  buffer = new FakeBuffer();
  static withhold = false;
  constructor() {
    super();
    if (!FakeSource.withhold) queueMicrotask(() => this.dispatchEvent(new Event('sourceopen')));
  }
  addSourceBuffer() {
    return this.buffer;
  }
  endOfStream() {}
}

class FakeAudio extends EventTarget {
  currentTime = 0;
  paused = true;
  seeking = false;
  readyState = 4;
  volume = 1;
  muted = false;
  playbackRate = 1;
  defaultPlaybackRate = 1;
  src = '';
  played = 0;
  /** What the element has buffered, in seconds. */
  buffered = { length: 1, start: () => 0, end: () => 100 };
  play() {
    this.paused = false;
    this.played += 1;
    return Promise.resolve();
  }
  pause() {
    this.paused = true;
  }
  removeAttribute() {}
  load() {}
}

/** A one-packet Ogg Opus file (invented bytes) that the engine can parse. */
function oggBytes(): Uint8Array {
  const text = (value: string) => [...value].map((c) => c.charCodeAt(0));
  const page = (data: number[], position: number) => [
    ...text('OggS'),
    0,
    0,
    position,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    ...new Array(12).fill(0),
    1,
    data.length,
    ...data,
  ];
  const head = [...text('OpusHead'), 1, 1, 56, 1, 128, 187, 0, 0, 0, 0, 0];
  return Uint8Array.from([...page(head, 0), ...page(text('OpusTags'), 0), ...page([1, 2, 3], 192)]);
}

const chunk = (startMs: number, endMs: number, track: 'microphone' | 'meeting' = 'meeting') => ({
  track,
  startMs,
  endMs,
  url: `scribe-media://media/n/${track}/${startMs}`,
});

class FakeGain {
  ramps: number[] = [];
  value = 0;
  gain = {
    value: 0,
    cancelScheduledValues: () => undefined,
    setValueAtTime: () => undefined,
    linearRampToValueAtTime: (to: number) => {
      this.ramps.push(to);
    },
  };
  context = { currentTime: 0 };
  disconnected = 0;
  connect() {}
  disconnect() {
    this.disconnected += 1;
  }
}

class FakeContext {
  state: string;
  gains: FakeGain[] = [];
  destination = {};
  constructor(
    state: string,
    private readonly resumes: boolean,
  ) {
    this.state = state;
  }
  resume() {
    if (!this.resumes) return new Promise<void>(() => undefined);
    this.state = 'running';
    return Promise.resolve();
  }
  createGain() {
    return this.gains[this.gains.push(new FakeGain()) - 1];
  }
  createMediaElementSource() {
    return { connect: () => undefined };
  }
}

function setup(failFetch = false, context: FakeContext | null = null) {
  let listener: (position: PlaybackPosition) => void = () => undefined;
  const call = vi.fn(async (name: string, request: { positionMs: number }) => {
    await Promise.resolve();
    if (name === 'seekAudio')
      listener({ meetingId: 'm', positionMs: request.positionMs, isPlaying: true });
    if (name !== 'getPlaybackMedia') return undefined;
    return request.positionMs < 5000
      ? { chunks: [chunk(0, 5000), chunk(5000, 10_000)], nextPositionMs: null }
      : { chunks: [], nextPositionMs: null };
  });
  const backend = {
    call,
    on: (_name: string, handler: typeof listener) => {
      listener = handler;
      return () => undefined;
    },
  } as unknown as Backend;
  const audios: FakeAudio[] = [];
  const sources: FakeSource[] = [];
  const revoked: string[] = [];
  const parts = {
    createAudio: () => audios[audios.push(new FakeAudio()) - 1],
    createSource: () => sources[sources.push(new FakeSource()) - 1],
    createUrl: () => 'blob:x',
    revokeUrl: (value: string) => revoked.push(value),
    createContext: context ? () => context : undefined,
    fetchBytes: async () => {
      if (failFetch) throw new Error('nope');
      return oggBytes();
    },
  } as unknown as StreamParts;
  let clock = 0;
  const errors: string[] = [];
  const engine = new StreamEngine(
    backend,
    'm',
    (m) => errors.push(m),
    parts,
    () => clock,
  );
  const settle = async () => {
    for (let i = 0; i < 6; i++) {
      await vi.advanceTimersByTimeAsync(0);
      await Promise.resolve();
    }
  };
  return {
    engine,
    call,
    audios,
    sources,
    revoked,
    errors,
    settle,
    advance: (ms: number) => ((clock += ms), vi.advanceTimersByTimeAsync(50)),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  FakeSource.withhold = false;
  FakeBuffer.withhold = false;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('StreamEngine', () => {
  it('plays a track on one element and appends its chunks one after the other', async () => {
    const f = setup();
    void f.engine.seek(0);
    await f.settle();
    expect(f.audios).toHaveLength(1);
    expect(f.audios[0]?.played).toBe(1);
    const at = f.sources[0]?.buffer.appended.map((a) => a.at);
    // The header goes in at 0, then the two chunks at their own times.
    expect(at).toEqual([0, 0, 5]);
  });

  it('keeps appending while play() is pending, and fades in only once playback starts', async () => {
    // play() settles only once there is data ahead of the playhead; the next chunk supplies it.
    let start: () => void = () => undefined;
    vi.spyOn(FakeAudio.prototype, 'play').mockImplementation(
      () => new Promise<void>((resolve) => (start = resolve)),
    );
    const f = setup();
    void f.engine.seek(0);
    await f.settle();
    expect(f.sources[0]?.buffer.appended.map((a) => a.at)).toEqual([0, 0, 5]);
    await f.advance(100);
    expect(f.audios[0]?.volume).toBe(0);
    start();
    await f.settle();
    await f.advance(100);
    expect(f.audios[0]?.volume).toBeGreaterThan(0);
    expect(f.errors).toEqual([]);
  });

  it.each(['resolves', 'rejects'])(
    'ignores a play() that %s after the pipeline was stopped',
    async (outcome) => {
      let settle: () => void = () => undefined;
      vi.spyOn(FakeAudio.prototype, 'play').mockImplementation(
        () =>
          new Promise<void>((resolve, reject) => {
            settle = outcome === 'resolves' ? resolve : () => reject(new Error('late'));
          }),
      );
      const f = setup();
      void f.engine.seek(0);
      await f.settle();
      f.engine.dispose();
      settle();
      await f.settle();
      await f.advance(100);
      expect(f.audios[0]?.volume).toBe(0);
      expect(f.errors).toEqual([]);
      expect(f.audios).toHaveLength(1);
    },
  );

  it('connects nothing when the engine stops while the audio context is still resuming', async () => {
    const context = new FakeContext('suspended', true);
    let resume: () => void = () => undefined;
    context.resume = () =>
      new Promise<void>((resolve) => {
        resume = () => {
          context.state = 'running';
          resolve();
        };
      });
    const f = setup(false, context);
    void f.engine.seek(0);
    await f.settle();
    f.engine.dispose();
    resume();
    await f.settle();
    await f.advance(300);
    expect(context.gains).toHaveLength(0);
    expect(f.revoked).toEqual(['blob:x']);
    expect(f.audios[0]?.played).toBe(0);
  });

  it('sets the media source up while the audio context is still starting', async () => {
    const context = new FakeContext('suspended', false);
    const f = setup(false, context);
    void f.engine.seek(0);
    await vi.advanceTimersByTimeAsync(50);
    // The context has not resolved, yet the header is already in: the two waits overlap.
    expect(f.sources[0]?.buffer.appended).toHaveLength(1);
    expect(f.audios[0]?.played).toBe(0);
    await vi.advanceTimersByTimeAsync(400);
    await f.settle();
    expect(f.audios[0]?.played).toBe(1);
    f.engine.dispose();
  });

  it('connects no gain node when setup fails while the context is still resuming', async () => {
    const context = new FakeContext('suspended', true);
    let resume: () => void = () => undefined;
    context.resume = () =>
      new Promise<void>((resolve) => {
        resume = () => {
          context.state = 'running';
          resolve();
        };
      });
    const f = setup(false, context);
    vi.spyOn(FakeSource.prototype, 'addSourceBuffer').mockImplementation(() => {
      throw new Error('unsupported');
    });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    void f.engine.seek(0);
    await f.settle();
    // Setup has failed and the opening was released; only now does the context come up.
    expect(f.revoked).toEqual(['blob:x']);
    resume();
    await f.settle();
    await f.advance(300);
    expect(context.gains).toHaveLength(0);
    f.engine.dispose();
  });

  it('releases the element, URL and gain node when the source cannot be set up', async () => {
    const context = new FakeContext('running', true);
    const f = setup(false, context);
    vi.spyOn(FakeSource.prototype, 'addSourceBuffer').mockImplementation(() => {
      throw new Error('unsupported');
    });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    void f.engine.seek(0);
    await f.settle();
    expect(f.revoked).toContain('blob:x');
    expect(f.audios[0]?.paused).toBe(true);
    f.engine.dispose();
  });

  it.each(['sourceopen', 'the first append'])(
    'releases an opening that is still waiting for %s when the engine stops or seeks',
    async (waiting) => {
      if (waiting === 'sourceopen') FakeSource.withhold = true;
      else FakeBuffer.withhold = true;
      const context = new FakeContext('running', true);
      const f = setup(false, context);
      void f.engine.seek(0);
      await f.settle();
      expect(f.revoked).toEqual([]);
      f.engine.dispose();
      await f.settle();
      expect(f.revoked).toEqual(['blob:x']);
      expect(f.audios[0]?.paused).toBe(true);
      expect(context.gains[0]?.disconnected).toBeGreaterThan(0);
      await f.advance(300);
      expect(f.audios).toHaveLength(1);
      expect(f.errors).toEqual([]);
    },
  );

  it.each(['sourceopen', 'the first append'])(
    'gives an opening the speed set while it waited for %s',
    async (waiting) => {
      if (waiting === 'sourceopen') FakeSource.withhold = true;
      else FakeBuffer.withhold = true;
      const f = setup();
      void f.engine.seek(0);
      await f.settle();
      f.engine.setRate(2);
      if (waiting === 'sourceopen') f.sources[0]?.dispatchEvent(new Event('sourceopen'));
      else f.sources[0]?.buffer.dispatchEvent(new Event('updateend'));
      FakeSource.withhold = false;
      FakeBuffer.withhold = false;
      await f.settle();
      expect(f.audios[0]?.playbackRate).toBe(2);
      expect(f.audios[0]?.defaultPlaybackRate).toBe(2);
    },
  );

  it('releases an opening that a later seek replaced, without touching the new one', async () => {
    FakeSource.withhold = true;
    const f = setup();
    void f.engine.seek(0);
    await f.settle();
    FakeSource.withhold = false;
    await f.engine.seek(1000);
    await f.settle();
    expect(f.revoked).toEqual(['blob:x']);
    expect(f.audios[0]?.paused).toBe(true);
    expect(f.audios).toHaveLength(2);
    expect(f.audios[1]?.played).toBe(1);
    f.engine.dispose();
  });

  it('falls back when the element fails before its opening finished', async () => {
    FakeSource.withhold = true;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const f = setup();
    void f.engine.seek(0);
    await f.settle();
    f.audios[0]?.dispatchEvent(new Event('error'));
    await f.settle();
    expect(warn).toHaveBeenCalledOnce();
    expect(f.revoked).toEqual(['blob:x']);
    f.engine.dispose();
  });

  it('ignores an element error that arrives after the pipeline was stopped', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const f = setup();
    void f.engine.seek(0);
    await f.settle();
    f.engine.dispose();
    f.audios[0]?.dispatchEvent(new Event('error'));
    await f.settle();
    expect(warn).not.toHaveBeenCalled();
    expect(f.audios).toHaveLength(1);
  });

  it('moves the element back to the clock only when it has drifted past the allowance', async () => {
    const f = setup();
    void f.engine.seek(0);
    await f.settle();
    const audio = f.audios[0] as FakeAudio;
    await f.advance(1000);
    audio.currentTime = 0.95;
    await f.advance(50);
    expect(audio.currentTime).toBe(0.95);
    audio.currentTime = 0.3;
    await f.advance(50);
    expect(audio.currentTime).toBeCloseTo(1.1, 1);
  });

  it('applies speed and volume to the element, and releases it when paused', async () => {
    const f = setup();
    void f.engine.seek(0);
    await f.settle();
    const audio = f.audios[0] as FakeAudio;
    await f.advance(100);
    f.engine.setRate(2);
    f.engine.setVolume(0.5, true);
    expect([audio.playbackRate, audio.defaultPlaybackRate, audio.volume, audio.muted]).toEqual([
      2,
      2,
      0.5,
      true,
    ]);
    f.engine.dispose();
    expect(audio.paused).toBe(true);
    expect(f.revoked).toEqual(['blob:x']);
  });

  it('fades in when playback starts, and follows the volume afterwards', async () => {
    const f = setup();
    void f.engine.seek(0);
    await f.settle();
    const audio = f.audios[0] as FakeAudio;
    expect(audio.volume).toBeLessThan(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(audio.volume).toBe(1);
    f.engine.setVolume(0.4, false);
    expect(audio.volume).toBeCloseTo(0.4);
  });

  it('seeks inside buffered audio on the same element, with a short fade out and in', async () => {
    const f = setup();
    void f.engine.seek(0);
    await f.settle();
    await vi.advanceTimersByTimeAsync(100);
    const audio = f.audios[0] as FakeAudio;
    const source = f.sources[0] as FakeSource;
    const volumes: number[] = [];
    void f.engine.seek(3000);
    for (let i = 0; i < 40; i++) {
      await vi.advanceTimersByTimeAsync(10);
      volumes.push(audio.volume);
    }
    await f.settle();
    expect(f.audios).toHaveLength(1);
    expect(f.sources).toHaveLength(1);
    expect(source.buffer.appended.length).toBe(3);
    expect(audio.currentTime).toBeCloseTo(3, 0);
    expect(Math.min(...volumes)).toBeLessThan(0.2);
    expect(audio.volume).toBe(1);
    expect(audio.paused).toBe(false);
  });

  it('fades through a gain node when the audio context runs, following volume and mute', async () => {
    const context = new FakeContext('running', true);
    const f = setup(false, context);
    void f.engine.seek(0);
    await vi.advanceTimersByTimeAsync(300);
    await f.settle();
    await vi.advanceTimersByTimeAsync(100);
    const audio = f.audios[0] as FakeAudio;
    const node = context.gains[0] as FakeGain;
    expect(audio.volume).toBe(1);
    expect(node.ramps.at(-1)).toBe(1);
    f.engine.setVolume(0.4, false);
    expect(node.ramps.at(-1)).toBeCloseTo(0.4);
    f.engine.setVolume(0.4, true);
    expect(node.ramps.at(-1)).toBe(0);
    expect(audio.muted).toBe(false);
  });

  it('fades through element volume when the audio context will not resume', async () => {
    const context = new FakeContext('suspended', false);
    const f = setup(false, context);
    void f.engine.seek(0);
    await vi.advanceTimersByTimeAsync(400);
    await f.settle();
    await vi.advanceTimersByTimeAsync(400);
    const audio = f.audios[0] as FakeAudio;
    expect(context.gains).toHaveLength(0);
    expect(audio.played).toBe(1);
    expect(audio.volume).toBe(1);
    f.engine.setVolume(0.4, false);
    expect(audio.volume).toBeCloseTo(0.4);
  });

  it('carries on with per-chunk playback from the clock when the audio cannot be read', async () => {
    vi.stubGlobal('Audio', FakeAudio);
    const f = setup(true);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    void f.engine.seek(0);
    await f.settle();
    await f.advance(500);
    await f.settle();
    expect(f.audios).toHaveLength(0);
    const seeks = f.call.mock.calls.filter(([name]) => name === 'seekAudio');
    expect(seeks.length).toBe(2);
    expect(f.errors).toEqual([]);
  });
});
