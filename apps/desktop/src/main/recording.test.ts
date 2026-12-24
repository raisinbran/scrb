// @vitest-environment node
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Library } from '@scrb/storage';
import { DEFAULT_JURISDICTIONS, needsPrivacyBanner } from '@scrb/app-core';
import type { FinalPassQueue } from '@scrb/app-core';
import type { RecordingSnapshot } from '@scrb/contracts';
import { RecordingController, recoverInterrupted, type RecordingWatch } from './recording.ts';
import { anyAlive } from './recording-watch.ts';
import type { LiveSetup } from './live-feed.ts';
import { ImportCoordinator } from './imports.ts';

// These tests exercise the Electron controller without launching a recording helper or using audio.
const fake = vi.hoisted(() => ({
  sealAudio: vi.fn(),
  scanDigitalSilenceBatch: vi.fn(),
  spawnSync: vi.fn(),
  execFile: vi.fn((...args: unknown[]) => {
    const callback = args.at(-1) as ((error: Error | null, stdout: string) => void) | undefined;
    callback?.(null, '');
  }),
  resolveSources: vi.fn(),
  switchSource: vi.fn(),
  sessions: [] as {
    end(reason: 'stopped' | 'pauseFailed' | 'workerFailed'): void;
    launchWorker(): void;
    trackMissing(track: 'microphone' | 'meeting'): void;
    state(status: 'recording' | 'paused', atNs: number | null): void;
  }[],
  workerEvents: [] as ((event: unknown) => void)[],
  adapterArgs: [] as { args: string[]; hasLiveDescriptor: boolean }[],
  prepareWindowsPipes: vi.fn(),
  windowsLaunches: 0,
}));

vi.mock('node:child_process', () => ({
  execFile: fake.execFile,
  spawnSync: fake.spawnSync,
}));
vi.mock('@scrb/app-core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@scrb/app-core')>()),
  sealAudio: fake.sealAudio,
  scanDigitalSilenceBatch: fake.scanDigitalSilenceBatch,
  RecordingSession: class {
    constructor(
      private readonly options: {
        launch: () => unknown;
        onStateChanged: (status: 'recording' | 'paused', reason: null, atNs: number | null) => void;
        onEnded: (reason: 'stopped' | 'pauseFailed' | 'workerFailed') => void;
        onTrackMissing: (track: 'microphone' | 'meeting') => void;
      },
    ) {
      fake.sessions.push(this);
    }

    launchWorker(): void {
      this.options.launch();
    }

    async start(): Promise<void> {
      this.options.launch();
      this.options.onStateChanged('recording', null, null);
    }

    trackMissing(track: 'microphone' | 'meeting'): void {
      this.options.onTrackMissing(track);
    }

    state(status: 'recording' | 'paused', atNs: number | null): void {
      this.options.onStateChanged(status, null, atNs);
    }

    async stop(): Promise<void> {
      this.end('stopped');
    }

    async switchSource(change: unknown): Promise<{ ok: boolean }> {
      return fake.switchSource(change);
    }

    end(reason: 'stopped' | 'pauseFailed' | 'workerFailed'): void {
      this.options.onEnded(reason);
    }
  },
}));
vi.mock('./live-feed.ts', () => ({
  LiveCaptureSession: class {
    async prepareWindowsPipes(): Promise<void> {
      fake.prepareWindowsPipes();
    }
    startWindowsHelper(): string[] {
      return ['--live-pipe', `invented-pipe-${++fake.windowsLaunches}`];
    }
    startHelper(): undefined {
      return undefined;
    }
    async stop(): Promise<void> {
      return undefined;
    }
  },
}));
vi.mock('@scrb/capture', () => ({
  ProcessAdapter: class {
    constructor(_helper: string, args: string[] = [], live?: unknown) {
      fake.adapterArgs.push({ args, hasLiveDescriptor: live !== undefined });
    }
    onEvent(listener: (event: unknown) => void): void {
      fake.workerEvents.push(listener);
    }
    onExit = vi.fn();
  },
}));
vi.mock('./sources.ts', () => ({
  resolveSources: fake.resolveSources,
  listInputDevices: vi.fn(),
  listMeetingApps: vi.fn(),
}));

const NS_PER_MS = 1_000_000;

function libraryStub(interruptedRecordings: string[] = []) {
  let nextId = 0;
  const library = {
    openReport: { interruptedRecordings },
    meetingPaths: vi.fn((meetingId: string) => ({ audio: join('meetings', meetingId, 'audio') })),
    listMeetings: vi.fn(() => []),
    updateMeeting: vi.fn<(id: string, patch: unknown) => Promise<void>>(async () => undefined),
    createMeeting: vi.fn(async () => ({ id: `meeting-${++nextId}` })),
    logger: { log: vi.fn() },
  };
  return library;
}

function completion() {
  let resolve!: (value: { outcome: 'ready'; endNs: number }) => void;
  const promise = new Promise<{ outcome: 'ready'; endNs: number }>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

afterEach(() => {
  // The platform spy from the source-switch tests must not leak into the Windows launch test.
  vi.restoreAllMocks();
});

beforeEach(() => {
  vi.resetAllMocks();
  fake.sessions.length = 0;
  fake.workerEvents.length = 0;
  fake.adapterArgs.length = 0;
  fake.windowsLaunches = 0;
  fake.resolveSources.mockResolvedValue({
    source: 'wholeComputer',
    mic: 'default',
    micFellBack: false,
  });
  fake.spawnSync.mockReturnValue({ status: 0 });
  fake.scanDigitalSilenceBatch.mockResolvedValue('complete');
});

describe('recoverInterrupted in the Electron controller', () => {
  it('does not seal or change a meeting whose writer lock is still held', async () => {
    const library = libraryStub(['recording-1']);
    fake.spawnSync.mockReturnValue({ status: 3 });
    fake.sealAudio.mockImplementation(
      async (_audio: string, writerAlive: () => Promise<boolean>) => {
        expect(await writerAlive()).toBe(true);
        return { outcome: 'writerAlive', endNs: 0 };
      },
    );

    await recoverInterrupted(library as unknown as Library, 'capture-helper');

    expect(fake.spawnSync).toHaveBeenCalledWith('capture-helper', [
      'check-lock',
      join('meetings', 'recording-1', 'audio', 'writer.lock'),
    ]);
    expect(library.updateMeeting).not.toHaveBeenCalled();
  });

  it.each([
    ['recovered', null, 'recovered'],
    ['ready', null, 'ready'],
    ['ready', 'queue', 'finalPassRunning'],
  ] as const)('seals %s with queue %s to %s', async (outcome, queueChoice, status) => {
    const library = libraryStub(['recording-2']);
    const enqueue = vi.fn();
    const queue =
      queueChoice === 'queue'
        ? ({
            enqueue,
            pauseForRecording: vi.fn(),
            resumeAfterRecording: vi.fn(),
          } as unknown as FinalPassQueue)
        : null;
    fake.sealAudio.mockImplementation(
      async (_audio: string, writerAlive: () => Promise<boolean>) => {
        expect(await writerAlive()).toBe(false);
        return { outcome, endNs: 7_500 * NS_PER_MS };
      },
    );

    await recoverInterrupted(library as unknown as Library, 'capture-helper', queue);

    expect(library.updateMeeting).toHaveBeenCalledTimes(1);
    expect(library.updateMeeting).toHaveBeenCalledWith('recording-2', {
      status,
      durationMs: 7_500,
    });
    expect(enqueue).toHaveBeenCalledTimes(queueChoice === 'queue' ? 1 : 0);
    if (queueChoice === 'queue') expect(enqueue).toHaveBeenCalledWith('recording-2');
  });

  it('queues the final pass only after the recovered status was saved', async () => {
    const library = libraryStub(['recording-3']);
    const save = completion();
    library.updateMeeting.mockImplementation(async () => {
      await save.promise;
    });
    fake.sealAudio.mockResolvedValue({ outcome: 'ready', endNs: 5_000 * NS_PER_MS });
    const enqueue = vi.fn();

    const pending = recoverInterrupted(library as unknown as Library, 'capture-helper', {
      enqueue,
    } as unknown as FinalPassQueue);
    await vi.waitFor(() => expect(library.updateMeeting).toHaveBeenCalledTimes(1));
    expect(enqueue).not.toHaveBeenCalled();
    save.resolve({ outcome: 'ready', endNs: 0 });
    await pending;
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue).toHaveBeenCalledWith('recording-3');
  });

  it('does not mark a meeting recovered when sealing fails', async () => {
    const library = libraryStub(['recording-4']);
    fake.sealAudio.mockRejectedValue(new Error('cannot read chunks'));
    await expect(
      recoverInterrupted(library as unknown as Library, 'capture-helper'),
    ).rejects.toThrow('cannot read chunks');
    expect(library.updateMeeting).not.toHaveBeenCalled();
  });
});

describe('A meeting track that hears nothing', () => {
  it('does not wait for saved-sample scanning before acknowledging Stop', async () => {
    const library = libraryStub();
    let finishScan!: (status: 'complete') => void;
    const scan = new Promise<'complete'>((resolve) => {
      finishScan = resolve;
    });
    fake.scanDigitalSilenceBatch.mockReturnValueOnce(scan);
    fake.sealAudio.mockResolvedValue({ outcome: 'ready', endNs: 2_000 * NS_PER_MS });
    const controller = new RecordingController(
      library as unknown as Library,
      'capture-helper',
      vi.fn(),
      { read: () => ({ meetingAppId: 'whole-computer', micDeviceId: null }), save: vi.fn() },
    );
    await controller.handlers.startRecording!({ title: 'bounded scan' });
    const stop = controller.handlers.stopRecording!({});
    await expect(stop).resolves.toBeUndefined();
    await vi.waitFor(() => expect(fake.scanDigitalSilenceBatch).toHaveBeenCalledTimes(1));
    finishScan('complete');
    await controller.shutdown();
  });

  it('does not warn from an activity-only meeting-silence event', async () => {
    const emit = vi.fn();
    const controller = new RecordingController(
      libraryStub() as unknown as Library,
      'capture-helper',
      emit,
      { read: () => ({ meetingAppId: 'msedge.exe', micDeviceId: null }), save: vi.fn() },
    );
    await controller.handlers.startRecording!({ title: 'silent' });
    fake.sessions[0]!.launchWorker();

    fake.workerEvents.at(-1)?.({ type: 'meetingSilent' });

    expect(emit).not.toHaveBeenCalledWith('recordingHealth', expect.anything());
    await controller.shutdown();
  });
});

describe('Warnings during a recording', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  async function recording(
    watch: RecordingWatch = {},
    source: number[] | 'wholeComputer' = 'wholeComputer',
    platform: NodeJS.Platform = 'darwin',
  ) {
    vi.useFakeTimers();
    vi.spyOn(process, 'platform', 'get').mockReturnValue(platform);
    fake.resolveSources.mockResolvedValue({ source, mic: 'default', micFellBack: false });
    const controller = new RecordingController(
      libraryStub() as unknown as Library,
      'helper',
      vi.fn(),
      { read: () => ({ meetingAppId: 'app', micDeviceId: null }), save: vi.fn() },
      null,
      undefined,
      null,
      undefined,
      undefined,
      undefined,
      { freeBytes: async () => 50e9, ...watch },
    );
    await controller.handlers.startRecording!({});
    const kinds = async () => {
      const { health } = (await controller.handlers.getRecordingSnapshot!({})) as RecordingSnapshot;
      return health!.warnings.map((w) => w.kind);
    };
    const event = (e: object) => fake.workerEvents.at(-1)!(e);
    const micFor = async (seconds: number, micDb: number) => {
      for (let i = 0; i < seconds; i++) {
        event({ type: 'health', micDb, meetingDb: -30 });
        await vi.advanceTimersByTimeAsync(1000);
      }
    };
    return { controller, kinds, event, micFor };
  }

  it('warns after ten seconds of digital silence and clears when sound returns', async () => {
    const { kinds, micFor } = await recording();
    await micFor(10, -100);
    expect(await kinds()).toEqual([]);
    await micFor(1, -120);
    expect(await kinds()).toEqual(['micSilent']);
    await micFor(1, -60);
    expect(await kinds()).toEqual([]);
  });

  it('never calls a quiet room or a brief sound between checks silence', async () => {
    const { kinds, micFor, event } = await recording();
    await micFor(60, -90);
    await micFor(8, -100);
    event({ type: 'meter', micDb: -70, meetingDb: -100 });
    await micFor(8, -100);
    expect(await kinds()).toEqual([]);
  });

  it('does not count a pause as silence', async () => {
    const { kinds, micFor } = await recording();
    await micFor(8, -100);
    fake.sessions.at(-1)!.state('paused', 1);
    await micFor(20, -100);
    fake.sessions.at(-1)!.state('recording', 2);
    await micFor(9, -100);
    expect(await kinds()).toEqual([]);
  });

  it('stays quiet about silence when the setting is off, or the microphone has another fault', async () => {
    const off = await recording({ micSilenceWarning: () => false });
    await off.micFor(20, -100);
    expect(await off.kinds()).toEqual([]);
    const blocked = await recording();
    blocked.event({ type: 'permissionLost', track: 'microphone' });
    await blocked.micFor(20, -100);
    expect(await blocked.kinds()).toEqual(['permissionLost']);
  });

  it('warns once when the disk runs low and clears only with room to spare', async () => {
    let free = 1.9e9;
    const { kinds, controller } = await recording({ freeBytes: async () => free });
    await vi.advanceTimersByTimeAsync(0);
    expect(await kinds()).toEqual(['lowDisk']);
    free = 2.2e9;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await kinds()).toEqual(['lowDisk']);
    free = 3e9;
    await vi.advanceTimersByTimeAsync(11_000);
    expect(await kinds()).toEqual([]);
    const { health } = (await controller.handlers.getRecordingSnapshot!({})) as RecordingSnapshot;
    expect(health!.diskFreeBytes).toBe(3e9);
  });

  it('does not warn when free space cannot be read', async () => {
    const { kinds } = await recording({ freeBytes: () => Promise.reject(new Error('gone')) });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await kinds()).toEqual([]);
  });

  it('says the meeting app closed when the Windows helper reports it, in place of a dead stream', async () => {
    const { kinds, event } = await recording({}, [70], 'win32');
    event({ type: 'streamDead', track: 'meeting' });
    event({ type: 'sourceChanged' });
    expect(await kinds()).toEqual(['audioMissing']);
    event({ type: 'sourceChanged', alive: false });
    event({ type: 'streamDead', track: 'meeting' });
    fake.sessions.at(-1)!.trackMissing('meeting');
    expect(await kinds()).toEqual(['meetingAppExited']);
  });

  it('notices on the Mac when every process of the app is gone, until another app is picked', async () => {
    let alive = true;
    const seen = vi.fn();
    const { kinds, controller } = await recording(
      {
        anyAlive: (pids) => {
          seen(pids);
          return alive;
        },
      },
      [7, 8],
    );
    await vi.advanceTimersByTimeAsync(3000);
    expect(seen).toHaveBeenLastCalledWith([7, 8]);
    expect(await kinds()).toEqual([]);
    alive = false;
    await vi.advanceTimersByTimeAsync(3000);
    expect(await kinds()).toEqual(['meetingAppExited']);
    alive = true;
    fake.resolveSources.mockResolvedValue({ source: [9], mic: 'default', micFellBack: false });
    fake.switchSource.mockResolvedValue({ ok: true });
    await controller.handlers.selectSources!({ meetingAppId: 'other', micDeviceId: null });
    expect(await kinds()).toEqual(['deviceChanged']);
  });

  it('never watches the stand-in for an app that was not running', async () => {
    const seen = vi.fn(() => false);
    const { kinds } = await recording({ anyAlive: seen }, [-1]);
    await vi.advanceTimersByTimeAsync(3000);
    expect(seen).not.toHaveBeenCalled();
    expect(await kinds()).toEqual([]);
  });

  it('counts a process as gone only when the system says it does not exist', () => {
    const failing = (code: string) => () => {
      throw Object.assign(new Error(code), { code });
    };
    expect(anyAlive([1], failing('ESRCH'))).toBe(false);
    expect(anyAlive([1], failing('EPERM'))).toBe(true);
    expect(anyAlive([process.pid])).toBe(true);
  });
});

describe('Start while the previous recording is finishing', () => {
  it('blocks imports until preemption completes', async () => {
    const library = libraryStub();
    let release!: () => void;
    const cleanup = new Promise<void>((resolve) => {
      release = resolve;
    });
    const controller = new RecordingController(
      library as unknown as Library,
      'capture-helper',
      vi.fn(),
      { read: () => ({ meetingAppId: 'whole-computer', micDeviceId: null }), save: vi.fn() },
      null,
      undefined,
      null,
      () => cleanup,
    );
    const run = vi.fn();
    const imports = new ImportCoordinator({
      library: library as unknown as Library,
      chooseFile: async () => null,
      run,
      recordingBusy: () => controller.isBusy(),
      privacyBanner: async () => false,
      emit: vi.fn(),
    });
    fake.sealAudio.mockResolvedValue({ outcome: 'ready', endNs: NS_PER_MS });
    const start = controller.handlers.startRecording!({});
    try {
      expect(controller.isBusy()).toBe(true);
      await expect(
        imports.handlers.importAudioFile!({ fileToken: 'unused', buildVoiceProfiles: false }),
      ).rejects.toMatchObject({ code: 'conflict' });
      await expect(controller.handlers.startRecording!({})).rejects.toMatchObject({
        code: 'conflict',
      });
      expect(fake.resolveSources).not.toHaveBeenCalled();
      expect(library.createMeeting).not.toHaveBeenCalled();
      expect(fake.adapterArgs).toEqual([]);
      expect(run).not.toHaveBeenCalled();
      release();
      await expect(start).resolves.toEqual({ meetingId: 'meeting-1' });
      expect(fake.adapterArgs).toHaveLength(1);
    } finally {
      release();
      await start;
      await controller.shutdown();
      await imports.shutdown();
    }
    expect(controller.isBusy()).toBe(false);
  });

  it('releases Start after preemption fails', async () => {
    const library = libraryStub();
    const preempt = vi
      .fn()
      .mockRejectedValueOnce(new Error('cleanup failed'))
      .mockResolvedValue(undefined);
    const controller = new RecordingController(
      library as unknown as Library,
      'capture-helper',
      vi.fn(),
      { read: () => ({ meetingAppId: 'whole-computer', micDeviceId: null }), save: vi.fn() },
      null,
      undefined,
      null,
      preempt,
    );
    fake.sealAudio.mockResolvedValue({ outcome: 'ready', endNs: NS_PER_MS });
    await expect(controller.handlers.startRecording!({})).rejects.toThrow('cleanup failed');
    expect(controller.isBusy()).toBe(false);
    expect(library.createMeeting).not.toHaveBeenCalled();
    expect(fake.adapterArgs).toEqual([]);
    expect(await controller.handlers.getRecordingSnapshot!(undefined)).toMatchObject({
      state: { status: 'idle' },
    });
    try {
      await expect(controller.handlers.startRecording!({})).resolves.toEqual({
        meetingId: 'meeting-1',
      });
    } finally {
      await controller.shutdown();
    }
  });

  it('holds final passes while recording and releases them after Stop, or after a failed Start', async () => {
    const library = libraryStub();
    const order: string[] = [];
    const queue = {
      enqueue: vi.fn(() => order.push('enqueue')),
      pauseForRecording: vi.fn(() => order.push('pause')),
      resumeAfterRecording: vi.fn(() => order.push('resume')),
    } as unknown as FinalPassQueue;
    const preempt = vi
      .fn()
      .mockRejectedValueOnce(new Error('cleanup failed'))
      .mockResolvedValue(undefined);
    const controller = new RecordingController(
      library as unknown as Library,
      'capture-helper',
      vi.fn(),
      { read: () => ({ meetingAppId: 'whole-computer', micDeviceId: null }), save: vi.fn() },
      queue,
      undefined,
      null,
      preempt,
    );
    fake.sealAudio.mockResolvedValue({ outcome: 'ready', endNs: NS_PER_MS });
    await expect(controller.handlers.startRecording!({})).rejects.toThrow('cleanup failed');
    expect(order).toEqual(['pause', 'resume']);
    order.length = 0;
    try {
      await controller.handlers.startRecording!({});
      expect(order).toEqual(['pause']);
      await controller.handlers.stopRecording!(undefined);
    } finally {
      await controller.shutdown();
    }
    expect(order).toEqual(['pause', 'enqueue', 'resume']);
  });

  it('releases held final passes when Start fails and the live cleanup also fails', async () => {
    const library = libraryStub();
    const queue = {
      enqueue: vi.fn(),
      pauseForRecording: vi.fn(),
      resumeAfterRecording: vi.fn(),
    } as unknown as FinalPassQueue;
    const controller = new RecordingController(
      library as unknown as Library,
      'capture-helper',
      vi.fn(),
      { read: () => ({ meetingAppId: 'whole-computer', micDeviceId: null }), save: vi.fn() },
      queue,
      undefined,
      null,
      vi.fn().mockRejectedValue(new Error('cleanup failed')),
    );
    (controller as unknown as { live: unknown }).live = {
      stop: vi.fn().mockRejectedValue(new Error('live cleanup failed')),
    };
    await expect(controller.handlers.startRecording!({})).rejects.toThrow('live cleanup failed');
    expect(queue.pauseForRecording).toHaveBeenCalledTimes(1);
    expect(queue.resumeAfterRecording).toHaveBeenCalledTimes(1);
    expect(controller.isBusy()).toBe(false);
    expect(library.createMeeting).not.toHaveBeenCalled();
    expect(fake.adapterArgs).toEqual([]);
    await controller.shutdown();
  });

  it('refuses Start after onEnded clears the session but before Stop finishes sealing', async () => {
    const library = libraryStub();
    const sealing = completion();
    fake.sealAudio.mockReturnValueOnce(sealing.promise).mockResolvedValue({
      outcome: 'ready',
      endNs: 1_000 * NS_PER_MS,
    });
    const controller = new RecordingController(
      library as unknown as Library,
      'capture-helper',
      vi.fn(),
      { read: () => ({ meetingAppId: 'whole-computer', micDeviceId: null }), save: vi.fn() },
    );
    const start = controller.handlers.startRecording!;

    expect(await start({ title: 'first' })).toEqual({ meetingId: 'meeting-1' });
    fake.sessions[0]!.end('stopped');
    await vi.waitFor(() => expect(fake.sealAudio).toHaveBeenCalledTimes(1));

    await expect(start({ title: 'too early' })).rejects.toMatchObject({ code: 'conflict' });
    expect(library.createMeeting).toHaveBeenCalledTimes(1);
    expect(fake.resolveSources).toHaveBeenCalledTimes(1);

    sealing.resolve({ outcome: 'ready', endNs: 1_000 * NS_PER_MS });
    await vi.waitFor(() =>
      expect(library.updateMeeting).toHaveBeenCalledWith('meeting-1', {
        status: 'ready',
        durationMs: 1_000,
      }),
    );
    await vi.waitFor(async () => {
      expect(await start({ title: 'second' })).toEqual({ meetingId: 'meeting-2' });
    });
    expect(library.createMeeting).toHaveBeenCalledTimes(2);
    await controller.shutdown();
  });

  it('keeps one warning per lost track and clears it when access returns', async () => {
    const emit = vi.fn();
    const controller = new RecordingController(
      libraryStub() as unknown as Library,
      'helper',
      emit,
      {
        read: () => ({ meetingAppId: 'whole-computer', micDeviceId: null }),
        save: vi.fn(),
      },
    );
    await controller.handlers.startRecording!({});
    const send = fake.workerEvents[0]!;
    const last = () =>
      emit.mock.calls.filter(([name]) => name === 'recordingHealth').at(-1)?.[1] as {
        level: string;
        warnings: { kind: string; track?: string; message: string }[];
      };
    send({ type: 'permissionLost', track: 'microphone' });
    send({ type: 'permissionLost', track: 'microphone' });
    expect(last().warnings).toHaveLength(1);
    expect(last().warnings[0]?.message).toBe(
      "Microphone access was lost. Check your operating system's microphone privacy settings.",
    );
    expect(last().level).toBe('warning');

    // A reopen while blocked must not clear it.
    send({ type: 'streamReopened', track: 'microphone' });
    expect(last().warnings).toHaveLength(1);

    send({ type: 'permissionRestored', track: 'microphone' });
    expect(last()).toMatchObject({ level: 'ok', warnings: [] });

    send({ type: 'permissionLost', track: 'microphone' });
    expect(last().warnings).toMatchObject([{ kind: 'permissionLost', track: 'microphone' }]);
    await controller.shutdown();
  });

  it('clears the missing-microphone start warning when the microphone reopens', async () => {
    const emit = vi.fn();
    const controller = new RecordingController(
      libraryStub() as unknown as Library,
      'helper',
      emit,
      {
        read: () => ({ meetingAppId: 'whole-computer', micDeviceId: null }),
        save: vi.fn(),
      },
    );
    await controller.handlers.startRecording!({});
    const send = fake.workerEvents[0]!;
    const last = () =>
      emit.mock.calls.filter(([name]) => name === 'recordingHealth').at(-1)?.[1] as {
        level: string;
        warnings: { kind: string; track?: string; message: string }[];
      };
    send({ type: 'writeError', track: 'meeting' });
    fake.sessions[0]!.trackMissing('microphone');
    expect(last().warnings).toHaveLength(2);
    send({ type: 'streamReopened', track: 'microphone' });
    expect(last().warnings).toMatchObject([{ kind: 'audioMissing', track: 'meeting' }]);
    expect(last().warnings).toHaveLength(1);
    expect(last().level).toBe('failed');
    await controller.shutdown();
  });

  it('clears only the recovered warning and keeps unrelated ones', async () => {
    const emit = vi.fn();
    const controller = new RecordingController(
      libraryStub() as unknown as Library,
      'helper',
      emit,
      {
        read: () => ({ meetingAppId: 'whole-computer', micDeviceId: null }),
        save: vi.fn(),
      },
    );
    await controller.handlers.startRecording!({});
    const send = fake.workerEvents[0]!;
    send({ type: 'writeError', track: 'meeting' });
    send({ type: 'permissionLost', track: 'microphone' });
    send({ type: 'streamDead', track: 'microphone', message: 'x' });
    send({ type: 'permissionRestored', track: 'microphone' });
    send({ type: 'streamReopened', track: 'microphone' });
    const health = emit.mock.calls.filter(([name]) => name === 'recordingHealth').at(-1)?.[1];
    expect(health).toMatchObject({
      level: 'failed',
      warnings: [{ kind: 'audioMissing', track: 'meeting' }],
    });
    expect(health.warnings).toHaveLength(1);
    await controller.shutdown();
  });

  it('uses acknowledged session-clock nanoseconds for pause spans, not delayed wall time', async () => {
    const emit = vi.fn();
    const controller = new RecordingController(
      libraryStub() as unknown as Library,
      'helper',
      emit,
      { read: () => ({ meetingAppId: 'whole-computer', micDeviceId: null }), save: vi.fn() },
    );
    fake.sealAudio.mockResolvedValue({ outcome: 'ready', endNs: 4_000_000_000 });
    await controller.handlers.startRecording!({});
    fake.sessions[0]!.state('paused', 1_501_125_000);
    fake.sessions[0]!.state('recording', 3_003_250_000);

    expect(
      ((await controller.handlers.getRecordingSnapshot!({})) as { pauseSpans: unknown[] })
        .pauseSpans,
    ).toEqual([{ startMs: 1501.125, endMs: 3003.25, reason: 'user' }]);
    expect(emit).toHaveBeenCalledWith('pauseSpansChanged', {
      meetingId: 'meeting-1',
      spans: [{ startMs: 1501.125, endMs: 3003.25, reason: 'user' }],
    });
    await controller.shutdown();
  });

  it('clears confirmed pause spans after the recording becomes idle', async () => {
    const emit = vi.fn();
    const controller = new RecordingController(
      libraryStub() as unknown as Library,
      'helper',
      emit,
      { read: () => ({ meetingAppId: 'whole-computer', micDeviceId: null }), save: vi.fn() },
    );
    fake.sealAudio.mockResolvedValue({ outcome: 'ready', endNs: 2_000_000_000 });
    await controller.handlers.startRecording!({});
    fake.sessions[0]!.state('paused', 1_000_000_000);
    expect(
      ((await controller.handlers.getRecordingSnapshot!({})) as { pauseSpans: unknown[] })
        .pauseSpans,
    ).toHaveLength(1);
    await controller.shutdown();
    expect(
      ((await controller.handlers.getRecordingSnapshot!({})) as { pauseSpans: unknown[] })
        .pauseSpans,
    ).toEqual([]);
    expect(emit).toHaveBeenCalledWith('pauseSpansChanged', {
      meetingId: 'meeting-1',
      spans: [],
    });
  });

  it('warns once per track on a write error and keeps the level meter', async () => {
    const emit = vi.fn();
    const controller = new RecordingController(
      libraryStub() as unknown as Library,
      'helper',
      emit,
      {
        read: () => ({ meetingAppId: 'whole-computer', micDeviceId: null }),
        save: vi.fn(),
      },
    );
    await controller.handlers.startRecording!({});
    const send = fake.workerEvents[0]!;
    send({ type: 'writeError', track: 'microphone', message: 'disk write failed' });
    send({ type: 'writeError', track: 'microphone', message: 'disk write failed' });
    send({ type: 'writeError', message: 'session.log write failed' });
    send({ type: 'meter', micDb: -20, meetingDb: -30 });
    send({ type: 'meter', micDb: -120, meetingDb: -120 });
    send({ type: 'health', micDb: -19, meetingDb: -29 });

    const health = emit.mock.calls.filter(([name]) => name === 'recordingHealth');
    expect(health).toHaveLength(2);
    expect(health.at(-1)?.[1]).toMatchObject({
      level: 'failed',
      warnings: [
        { kind: 'audioMissing', track: 'microphone' },
        { kind: 'audioMissing', message: 'Part of this recording could not be saved.' },
      ],
    });
    expect(emit).toHaveBeenCalledWith('levelMeter', { micDb: -20, meetingDb: -30 });
    expect(emit).not.toHaveBeenCalledWith('levelMeter', { micDb: -19, meetingDb: -29 });
    await controller.shutdown();
  });

  it('warns once while a stream stays dead, clears on reopen, and warns again if it dies after', async () => {
    const emit = vi.fn();
    const controller = new RecordingController(
      libraryStub() as unknown as Library,
      'helper',
      emit,
      {
        read: () => ({ meetingAppId: 'whole-computer', micDeviceId: null }),
        save: vi.fn(),
      },
    );
    await controller.handlers.startRecording!({});
    const send = fake.workerEvents[0]!;
    send({ type: 'streamDead', track: 'meeting' });
    send({ type: 'streamDead', track: 'meeting' });
    send({ type: 'streamReopened', track: 'meeting' });
    send({ type: 'serviceRestarted', track: 'meeting' });

    const health = emit.mock.calls.filter(([name]) => name === 'recordingHealth');
    // Dead (one warning), reopened (cleared), dead again (one warning).
    expect(health).toHaveLength(3);
    expect(health.at(-1)?.[1]).toMatchObject({
      level: 'warning',
      warnings: [{ kind: 'audioMissing', track: 'meeting' }],
    });
    expect(health.at(-1)?.[1].warnings).toHaveLength(1);
    await controller.shutdown();
  });
});

describe('Changing sources during a recording', () => {
  const saved = { meetingAppId: 'app.old', micDeviceId: 'mic-old' };

  async function recording(platform: NodeJS.Platform = 'darwin') {
    vi.spyOn(process, 'platform', 'get').mockReturnValue(platform);
    const emit = vi.fn();
    const save = vi.fn();
    const controller = new RecordingController(
      libraryStub() as unknown as Library,
      'helper',
      emit,
      { read: () => saved, save },
    );
    await controller.handlers.startRecording!({});
    const select = (selection: unknown) => controller.handlers.selectSources!(selection);
    return { controller, emit, save, select };
  }

  const resolved = (over: object) =>
    fake.resolveSources.mockResolvedValue({
      source: 'wholeComputer',
      mic: 'mic-new',
      micFellBack: false,
      ...over,
    });

  it('switches the microphone, saves it only after the ack, and notes it as information', async () => {
    const { controller, emit, save, select } = await recording();
    resolved({});
    fake.switchSource.mockResolvedValue({ ok: true });
    await select({ ...saved, micDeviceId: 'mic-new' });
    expect(fake.switchSource).toHaveBeenCalledWith({ mic: 'mic-new' });
    expect(save).toHaveBeenCalledWith({ ...saved, micDeviceId: 'mic-new' });
    const health = emit.mock.calls.filter(([name]) => name === 'recordingHealth').at(-1)![1];
    expect(health).toMatchObject({ level: 'ok', warnings: [{ kind: 'deviceChanged' }] });
    await controller.shutdown();
  });

  it('switches the meeting app and sends its process IDs', async () => {
    const { controller, save, select } = await recording();
    resolved({ source: [7, 8] });
    fake.switchSource.mockResolvedValue({ ok: true });
    await select({ ...saved, meetingAppId: 'app.new' });
    expect(fake.switchSource).toHaveBeenCalledWith({ source: [7, 8] });
    expect(save).toHaveBeenCalled();
    await controller.shutdown();
  });

  it('passes followApp for Teams and omits it for ordinary apps', async () => {
    const { controller, save, select } = await recording('win32');
    resolved({ source: [70], followApp: 'ms-teams.exe' });
    fake.switchSource.mockResolvedValue({ ok: true });
    await select({ ...saved, meetingAppId: 'ms-teams.exe' });
    expect(fake.switchSource).toHaveBeenCalledWith({ source: [70], followApp: 'ms-teams.exe' });
    resolved({ source: [50] });
    fake.switchSource.mockResolvedValue({ ok: true });
    await select({ ...saved, meetingAppId: 'app.new' });
    expect(fake.switchSource).toHaveBeenLastCalledWith({ source: [50] });
    expect(save).toHaveBeenLastCalledWith({ ...saved, meetingAppId: 'app.new' });
    await controller.shutdown();
  });

  it('does not save and says so when the helper rolls back', async () => {
    const { controller, save, emit, select } = await recording();
    resolved({});
    fake.switchSource.mockResolvedValue({ ok: false });
    await expect(select({ ...saved, micDeviceId: 'mic-new' })).rejects.toThrow(
      'Still recording with the previous one',
    );
    expect(save).not.toHaveBeenCalled();
    expect(emit.mock.calls.some(([name]) => name === 'recordingHealth')).toBe(false);
    await controller.shutdown();
  });

  it('does not save when the command itself fails', async () => {
    const { controller, save, select } = await recording();
    resolved({});
    fake.switchSource.mockRejectedValue(new Error('The capture worker stopped.'));
    await expect(select({ ...saved, micDeviceId: 'mic-new' })).rejects.toThrow('Could not switch');
    expect(save).not.toHaveBeenCalled();
    await controller.shutdown();
  });

  it('rejects a missing microphone and an app with no audio process before sending anything', async () => {
    const { controller, save, select } = await recording();
    resolved({ micFellBack: true, mic: 'default' });
    await expect(select({ ...saved, micDeviceId: 'gone' })).rejects.toThrow('not available');
    resolved({ source: [-1] });
    await expect(select({ ...saved, meetingAppId: 'quiet' })).rejects.toThrow('not playing audio');
    expect(fake.switchSource).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    await controller.shutdown();
  });

  it('rejects a request that changes both fields before resolving or sending', async () => {
    const { controller, save, select } = await recording();
    fake.resolveSources.mockClear();
    await expect(select({ meetingAppId: 'app.new', micDeviceId: 'mic-new' })).rejects.toThrow(
      'one at a time',
    );
    expect(fake.resolveSources).not.toHaveBeenCalled();
    expect(fake.switchSource).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    await controller.shutdown();
  });

  it('does nothing for an unchanged selection', async () => {
    const { controller, save, select } = await recording();
    await select(saved);
    expect(fake.switchSource).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    await controller.shutdown();
  });

  it('switches on Windows', async () => {
    const { controller, save, select } = await recording('win32');
    resolved({});
    fake.switchSource.mockResolvedValue({ ok: true });
    await select({ ...saved, micDeviceId: 'mic-new' });
    expect(fake.switchSource).toHaveBeenCalledWith({ mic: 'mic-new' });
    expect(save).toHaveBeenCalled();
    await controller.shutdown();
  });

  it('refuses a second switch while one is in flight', async () => {
    const { controller, select } = await recording();
    resolved({});
    let finish!: (ack: { ok: boolean }) => void;
    fake.switchSource.mockReturnValue(new Promise((done) => (finish = done)));
    const first = select({ ...saved, micDeviceId: 'mic-new' });
    await vi.waitFor(() => expect(fake.switchSource).toHaveBeenCalled());
    await expect(select({ ...saved, micDeviceId: 'mic-3' })).rejects.toThrow('Still switching');
    finish({ ok: true });
    await first;
    await controller.shutdown();
  });

  it('saves the choice while idle', async () => {
    const save = vi.fn();
    const controller = new RecordingController(
      libraryStub() as unknown as Library,
      'helper',
      vi.fn(),
      { read: () => saved, save },
    );
    await controller.handlers.selectSources!({ ...saved, micDeviceId: null });
    expect(save).toHaveBeenCalled();
  });
});

describe('Windows desktop live helper launch', () => {
  it.skipIf(process.platform !== 'win32')('uses a fresh pipe for helper restart', async () => {
    fake.sealAudio.mockResolvedValue({ outcome: 'ready', endNs: 0 });
    const controller = new RecordingController(
      libraryStub() as unknown as Library,
      'capture-helper',
      vi.fn(),
      { read: () => ({ meetingAppId: 'wholeComputer', micDeviceId: null }), save: vi.fn() },
      null,
      async () => false,
      {} as LiveSetup,
    );

    await controller.handlers.startRecording!({});
    expect(fake.prepareWindowsPipes).toHaveBeenCalledOnce();
    expect(fake.adapterArgs[0]).toEqual({
      args: ['--live-pipe', 'invented-pipe-1'],
      hasLiveDescriptor: false,
    });
    fake.sessions[0]!.launchWorker();
    expect(fake.adapterArgs[1]).toEqual({
      args: ['--live-pipe', 'invented-pipe-2'],
      hasLiveDescriptor: false,
    });
    await controller.shutdown();
  });
});

describe('Privacy banner flag per recording (Gate 4)', () => {
  const sources = {
    read: () => ({ meetingAppId: 'whole-computer', micDeviceId: null }),
    save: vi.fn(),
  };
  const flagOf = (emit: ReturnType<typeof vi.fn>) =>
    emit.mock.calls
      .filter(([name]) => name === 'recordingStateChanged')
      .map(([, state]) => (state as { privacyBannerRequired: boolean }).privacyBannerRequired);

  it('asks the location rule at every new recording, so a changed location applies to the next one', async () => {
    const emit = vi.fn();
    let location = { country: 'US', usState: 'IL' as string | null };
    const rule = vi.fn(async () => needsPrivacyBanner(location, DEFAULT_JURISDICTIONS, null));
    const controller = new RecordingController(
      libraryStub() as unknown as Library,
      'capture-helper',
      emit,
      sources,
      null,
      rule,
    );
    fake.sealAudio.mockResolvedValue({ outcome: 'ready', endNs: NS_PER_MS });
    const run = async () => {
      // The previous recording may still be sealing; Start is refused until it is done.
      await vi.waitFor(async () => {
        await controller.handlers.startRecording!({});
      });
      const snapshot = (await controller.handlers.getRecordingSnapshot!(undefined)) as {
        state: { privacyBannerRequired: boolean; meetingId: string };
      };
      fake.sessions.at(-1)!.end('stopped');
      return snapshot.state;
    };
    const first = await run();
    expect(first.privacyBannerRequired).toBe(true);
    // A listed state, three recordings in a row: the flag is set on each, not just the first.
    const second = await run();
    expect(second.privacyBannerRequired).toBe(true);
    expect(second.meetingId).not.toBe(first.meetingId);
    // The owner moves to an unlisted state: the next recording has no banner.
    location = { country: 'US', usState: 'NY' };
    expect((await run()).privacyBannerRequired).toBe(false);
    // And back to a listed one: the banner returns.
    location = { country: 'US', usState: 'WA' };
    expect((await run()).privacyBannerRequired).toBe(true);
    expect(rule).toHaveBeenCalledTimes(4);
    expect(flagOf(emit)).not.toContain(undefined);
    await controller.shutdown();
  });

  it('shows the banner when the rule cannot be read, rather than hiding it', async () => {
    const controller = new RecordingController(
      libraryStub() as unknown as Library,
      'capture-helper',
      vi.fn(),
      sources,
      null,
      async () => {
        throw new Error('unreadable rules file');
      },
    );
    await controller.handlers.startRecording!({});
    const snapshot = (await controller.handlers.getRecordingSnapshot!(undefined)) as {
      state: { privacyBannerRequired: boolean };
    };
    expect(snapshot.state.privacyBannerRequired).toBe(true);
    await controller.shutdown();
  });
});

describe('voice profile setting for new recordings', () => {
  it.each([true, false])('stores the current setting (%s) on the live meeting', async (enabled) => {
    fake.sealAudio.mockResolvedValue({ outcome: 'ready', endNs: 0 });
    const library = libraryStub();
    const controller = new RecordingController(
      library as unknown as Library,
      'capture-helper',
      vi.fn(),
      { read: () => ({ meetingAppId: 'whole-computer', micDeviceId: null }), save: vi.fn() },
      null,
      undefined,
      null,
      undefined,
      undefined,
      () => enabled,
    );

    await controller.handlers.startRecording!({ title: 'Invented call' });

    expect(library.createMeeting).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Invented call',
        source: 'recorded',
        status: 'recording',
        buildVoiceProfiles: enabled,
      }),
    );
    await controller.shutdown();
  });
});
