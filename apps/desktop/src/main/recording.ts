import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { statfs } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  RecordingSession,
  type DecodeRecoveryChunk,
  lateStartNsFor,
  scanDigitalSilenceBatch,
  sealAudio,
  type FinalPassQueue,
  type SessionEnd,
} from '@scrb/app-core';
import { ProcessAdapter, type Track } from '@scrb/capture';
import { decodeChunk, toolsIn } from '@scrb/transcription';
import {
  ContractError,
  type BackendEvents,
  type ConfirmedPauseSpan,
  type EventName,
  type RecordingHealth,
  type RecordingSnapshot,
  type RecordingState,
  type RecordingWarning,
  type SourceSelection,
} from '@scrb/contracts';
import { errorFields, type Library } from '@scrb/storage';
import type { CallHandlers } from './dispatch.ts';
import { listInputDevices, listMeetingApps, resolveSources } from './sources.ts';
import { MicCheckController } from './mic-check.ts';
import {
  DISK_CHECK_MS,
  DISK_OK_BYTES,
  LOW_DISK_BYTES,
  MicSilenceTimer,
  anyAlive,
} from './recording-watch.ts';
import { LiveCaptureSession, type LiveSetup } from './live-feed.ts';

type Emit = <K extends EventName>(name: K, payload: BackendEvents[K]) => void;

const IDLE: RecordingState = {
  status: 'idle',
  meetingId: null,
  elapsedMs: 0,
  pauseReason: null,
  privacyBannerRequired: false,
};

const trackMissingMessage = (track: Track): string =>
  track === 'microphone'
    ? 'No microphone audio is being captured.'
    : 'No meeting audio is being captured.';
const streamDeadMessage = (track: Track): string =>
  `${track === 'microphone' ? 'Microphone' : 'Meeting'} audio stopped. Reconnecting.`;

function recoveryDecoder(helper: string): DecodeRecoveryChunk | null {
  const ffmpeg = join(dirname(helper), process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  return existsSync(ffmpeg)
    ? (path, signal) => decodeChunk(toolsIn(dirname(helper)), path, signal)
    : null;
}

async function freeBytesAt(dir: string): Promise<number> {
  const info = await statfs(dir);
  return Number(info.bavail) * Number(info.bsize);
}

function lockHeld(helper: string, lock: string): boolean {
  return spawnSync(helper, ['check-lock', lock]).status === 3;
}

/**
 * Finishes any recording a crash left open. Runs at launch, before the window appears. A recording
 * that stopped cleanly but was cut off before its pass gets the pass now.
 */
export async function recoverInterrupted(
  library: Library,
  helper: string,
  finalPasses: FinalPassQueue | null = null,
): Promise<void> {
  for (const meetingId of library.openReport.interruptedRecordings) {
    const audio = library.meetingPaths(meetingId).audio;
    const sealed = await sealAudio(
      audio,
      async () => lockHeld(helper, join(audio, 'writer.lock')),
      lateStartNsFor(process.platform),
    );
    if (sealed.outcome === 'writerAlive') continue;
    const transcribe = sealed.outcome === 'ready' && finalPasses !== null;
    await library.updateMeeting(meetingId, {
      status: transcribe ? 'finalPassRunning' : sealed.outcome,
      durationMs: Math.round(sealed.endNs / 1e6),
    });
    if (transcribe) finalPasses.enqueue(meetingId);
  }
}

/** Where the chosen sources live, so the Settings screen and the Live pickers share one choice. */
export interface SourceStore {
  read(): SourceSelection;
  save(selection: SourceSelection): void;
}

export interface RecordingWatch {
  /** The "No audio detected warning" setting. */
  micSilenceWarning?: () => boolean;
  /** Free space where recordings are saved. */
  freeBytes?: () => Promise<number>;
  anyAlive?: (pids: readonly number[]) => boolean;
}

/** Runs real recordings for the UI. One recording at a time. */
export class RecordingController {
  private state: RecordingState = IDLE;
  private pauseSpans: ConfirmedPauseSpan[] = [];
  private health: RecordingHealth | null = null;
  private session: RecordingSession | null = null;
  private starting = false;
  private switching = false;
  private ticker: ReturnType<typeof setInterval> | undefined;
  private lastTick = 0;
  private finishing: Promise<void> | null = null;
  private writeErrors = new Set<string>();
  private readonly micCheck: MicCheckController;
  private deadStreams = new Set<Track>();
  private blockedTracks = new Set<Track>();
  private live: LiveCaptureSession | null = null;
  private readonly silenceQueue: string[] = [];
  private readonly silenceScheduled = new Set<string>();
  private activeSilenceScan: AbortController | null = null;
  private silenceScan: Promise<void> | null = null;
  private shuttingDown = false;
  private readonly micSilence = new MicSilenceTimer();
  private nextDiskCheck = 0;
  /** The picked app's processes, watched here where the helper does not report their exit. */
  private meetingPids: number[] = [];
  private meetingAppClosed = false;

  constructor(
    private readonly library: Library,
    private readonly helper: string,
    private readonly emit: Emit,
    private readonly sources: SourceStore,
    /** Null leaves a stopped meeting ready with no transcript. */
    private readonly finalPasses: FinalPassQueue | null = null,
    private readonly shouldShowPrivacyBanner: () => Promise<boolean> = async () => false,
    private readonly liveSetup: LiveSetup | null | (() => LiveSetup | null) = null,
    private readonly beforeCaptureStart: () => Promise<void> = async () => undefined,
    private readonly echoCancellation: () => boolean = () => false,
    private readonly buildVoiceProfiles: () => boolean = () => true,
    private readonly watch: RecordingWatch = {},
  ) {
    this.micCheck = new MicCheckController(
      helper,
      emit,
      () => this.session !== null || this.starting || this.finishing !== null,
    );
    this.resumeSilenceScans();
  }

  /** Starts resumable saved-sample scans after quick metadata recovery has finished. */
  private resumeSilenceScans(): void {
    for (const meeting of this.library.listMeetings()) {
      if (meeting.status !== 'recording')
        this.queueSilenceScan(this.library.meetingPaths(meeting.id).audio);
    }
  }

  private queueSilenceScan(audio: string): void {
    if (this.shuttingDown || this.silenceScheduled.has(audio)) return;
    this.silenceScheduled.add(audio);
    this.silenceQueue.push(audio);
    this.ensureSilenceScansRunning();
  }

  private ensureSilenceScansRunning(): void {
    if (this.silenceScan !== null || this.shuttingDown) return;
    this.silenceScan = this.runSilenceScans().finally(() => {
      this.silenceScan = null;
      if (this.silenceQueue.length > 0) this.ensureSilenceScansRunning();
    });
  }

  private async runSilenceScans(): Promise<void> {
    while (!this.shuttingDown && this.silenceQueue.length > 0) {
      const audio = this.silenceQueue.shift();
      if (!audio) continue;
      const abort = new AbortController();
      this.activeSilenceScan = abort;
      let status: Awaited<ReturnType<typeof scanDigitalSilenceBatch>> = 'pending';
      try {
        while (status === 'pending' && !abort.signal.aborted) {
          status = await scanDigitalSilenceBatch(audio, recoveryDecoder(this.helper), abort.signal);
          if (status === 'pending') await new Promise<void>((resolve) => setImmediate(resolve));
        }
      } catch (error) {
        this.library.logger.log('warn', 'digital-silence-scan-failed', errorFields(error));
      } finally {
        this.activeSilenceScan = null;
        this.silenceScheduled.delete(audio);
      }
    }
  }

  private update(patch: Partial<RecordingState>, atNs: number | null = null): void {
    const previous = this.state;
    this.state = { ...this.state, ...patch };
    const meetingId = previous.meetingId ?? this.state.meetingId;
    if (meetingId && atNs !== null) {
      const atMs = atNs / 1_000_000;
      if (previous.status !== 'paused' && this.state.status === 'paused') {
        this.pauseSpans.push({
          startMs: atMs,
          endMs: null,
          reason: this.state.pauseReason ?? 'user',
        });
        this.emit('pauseSpansChanged', { meetingId, spans: [...this.pauseSpans] });
      } else if (previous.status === 'paused' && this.state.status !== 'paused') {
        const last = this.pauseSpans.at(-1);
        if (last?.endMs === null) {
          this.pauseSpans[this.pauseSpans.length - 1] = { ...last, endMs: atMs };
          this.emit('pauseSpansChanged', { meetingId, spans: [...this.pauseSpans] });
        }
      }
    }
    if (this.state.status === 'idle') {
      this.pauseSpans = [];
      if (meetingId) this.emit('pauseSpansChanged', { meetingId, spans: [] });
    }
    this.emit('recordingStateChanged', this.state);
  }

  private warn(warning: Omit<RecordingWarning, 'atMs'>, level: RecordingHealth['level']): void {
    const warnings = [...(this.health?.warnings ?? []), { ...warning, atMs: this.state.elapsedMs }];
    // A later warning never hides an earlier failure.
    const worse = this.health?.level === 'failed' ? 'failed' : level;
    this.health = { level: worse, warnings, diskFreeBytes: this.health?.diskFreeBytes ?? 0 };
    this.emit('recordingHealth', this.health);
  }

  /** Drops a recovered track's warning. Writes and pause failures are never passed here, so they stay. */
  private clearWarning(matches: (warning: RecordingWarning) => boolean): void {
    if (!this.health) return;
    const warnings = this.health.warnings.filter((warning) => !matches(warning));
    if (warnings.length === this.health.warnings.length) return;
    this.health = {
      ...this.health,
      level: warnings.length === 0 ? 'ok' : this.health.level,
      warnings,
    };
    this.emit('recordingHealth', this.health);
  }

  /** A failed writer must be reported even if the other track keeps recording. */
  private writeError(track: Track | undefined): void {
    const key = track ?? 'session';
    if (this.writeErrors.has(key)) return;
    this.writeErrors.add(key);
    const message = track
      ? `The ${track} track is not being saved.`
      : 'Part of this recording could not be saved.';
    this.warn({ kind: 'audioMissing', message, ...(track ? { track } : {}) }, 'failed');
  }

  /** The helper repeats this while its reopen keeps failing. */
  private permissionLost(track: Track): void {
    if (this.blockedTracks.has(track)) return;
    this.blockedTracks.add(track);
    this.warn(
      {
        kind: 'permissionLost',
        track,
        message:
          track === 'microphone'
            ? "Microphone access was lost. Check your operating system's microphone privacy settings."
            : "Meeting audio access was lost. Check your operating system's audio capture permissions.",
      },
      'warning',
    );
  }

  private streamDead(track: Track): void {
    if (track === 'microphone') this.micSilence.reset();
    // Losing the stream is expected once its app has closed, and that warning already says so.
    if (track === 'meeting' && this.meetingAppClosed) return;
    if (this.deadStreams.has(track)) return;
    this.deadStreams.add(track);
    this.warn({ kind: 'audioMissing', track, message: streamDeadMessage(track) }, 'warning');
  }

  /** Only a microphone that is open, allowed and recording can be called silent. */
  private micLevel(micDb: number, now: number): void {
    const watching =
      this.state.status === 'recording' &&
      !this.deadStreams.has('microphone') &&
      !this.blockedTracks.has('microphone') &&
      (this.watch.micSilenceWarning?.() ?? true);
    if (!watching) this.micSilence.reset();
    const silent = watching && this.micSilence.sample(micDb, now);
    const warned = this.health?.warnings.some((w) => w.kind === 'micSilent') ?? false;
    if (silent && !warned) {
      this.warn(
        { kind: 'micSilent', track: 'microphone', message: 'No sound from the microphone.' },
        'warning',
      );
    } else if (!silent && warned) this.clearWarning((w) => w.kind === 'micSilent');
  }

  private meetingAppExited(): void {
    if (this.meetingAppClosed) return;
    this.meetingAppClosed = true;
    this.deadStreams.delete('meeting');
    this.clearWarning(
      (w) =>
        w.track === 'meeting' &&
        (w.message === streamDeadMessage('meeting') ||
          w.message === trackMissingMessage('meeting')),
    );
    this.warn(
      {
        kind: 'meetingAppExited',
        track: 'meeting',
        message: 'The meeting app closed, so its sound has stopped.',
      },
      'warning',
    );
  }

  private watchMeetingApp(source: number[] | 'wholeComputer'): void {
    this.meetingAppClosed = false;
    // The Windows helper reports the exit itself. -1 stands for an app that was not running.
    this.meetingPids =
      source === 'wholeComputer' || process.platform === 'win32'
        ? []
        : source.filter((pid) => pid > 0);
  }

  private async checkDisk(meetingId: string): Promise<void> {
    let free: number;
    try {
      free = await (this.watch.freeBytes?.() ?? freeBytesAt(this.library.paths.root));
    } catch {
      return; // A drive that cannot be measured is not evidence of a full one.
    }
    if (this.state.meetingId !== meetingId || !this.health) return;
    this.health = { ...this.health, diskFreeBytes: free };
    const warned = this.health.warnings.some((w) => w.kind === 'lowDisk');
    if (free < LOW_DISK_BYTES && !warned) {
      this.warn(
        { kind: 'lowDisk', message: 'Less than 2 GB of free space is left for recordings.' },
        'warning',
      );
    } else if (free >= DISK_OK_BYTES && warned) this.clearWarning((w) => w.kind === 'lowDisk');
  }

  private tick(): void {
    const now = Date.now();
    if (this.state.meetingId && now >= this.nextDiskCheck) {
      this.nextDiskCheck = now + DISK_CHECK_MS;
      void this.checkDisk(this.state.meetingId);
    }
    if (
      !this.meetingAppClosed &&
      this.meetingPids.length > 0 &&
      !(this.watch.anyAlive ?? anyAlive)(this.meetingPids)
    ) {
      this.meetingAppExited();
    }
    if (this.state.status === 'recording') {
      this.update({ elapsedMs: this.state.elapsedMs + (now - this.lastTick) });
    }
    this.lastTick = now;
  }

  private async finish(meetingId: string, end: SessionEnd): Promise<void> {
    try {
      await this.finishRecording(meetingId, end);
    } finally {
      // Whatever went wrong while sealing, held final passes must not stay held.
      this.finalPasses?.resumeAfterRecording();
    }
  }

  private async finishRecording(meetingId: string, end: SessionEnd): Promise<void> {
    clearInterval(this.ticker);
    this.session = null;
    const live = this.live;
    this.live = null;
    // Live cleanup never delays the capture Stop acknowledgement.
    await live?.stop();
    const audio = this.library.meetingPaths(meetingId).audio;
    const sealed = await sealAudio(
      audio,
      async () => lockHeld(this.helper, join(audio, 'writer.lock')),
      lateStartNsFor(process.platform),
    );
    const clean = end === 'stopped' && sealed.outcome === 'ready';
    const transcribe = clean && this.finalPasses !== null;
    await this.library.updateMeeting(meetingId, {
      status: transcribe ? 'finalPassRunning' : clean ? 'ready' : 'recovered',
      durationMs: Math.round(sealed.endNs / 1e6),
    });
    this.queueSilenceScan(audio);
    if (end === 'pauseFailed') {
      this.warn(
        {
          kind: 'pauseFailed',
          message:
            'The pause could not be confirmed, so the recording ended. Audio before it is saved.',
        },
        'failed',
      );
    } else if (end === 'workerFailed') {
      this.warn(
        { kind: 'audioMissing', message: 'Recording stopped because capture kept failing.' },
        'failed',
      );
    }
    this.update(IDLE);
    if (transcribe) this.finalPasses?.enqueue(meetingId);
  }

  private start = async ({ title }: { title?: string }): Promise<{ meetingId: string }> => {
    if (this.session || this.starting || this.finishing) {
      throw new ContractError({ code: 'conflict', message: 'A recording is already running.' });
    }
    this.starting = true;
    // Capture is never delayed for a final pass: stop the one running and hold the rest. The hold
    // belongs to a recording that exists. If Start fails in any way, including a failing cleanup,
    // the `finally` releases it; a recording that began keeps it until its own Stop.
    let began = false;
    this.finalPasses?.pauseForRecording();
    try {
      this.micCheck.stop('recordingStarted');
      await this.beforeCaptureStart();
      const started = await this.begin(title);
      began = true;
      return started;
    } catch (failure) {
      this.session = null;
      try {
        await this.live?.stop();
      } finally {
        this.live = null;
        this.update(IDLE);
      }
      throw failure;
    } finally {
      this.starting = false;
      if (!began) this.finalPasses?.resumeAfterRecording();
    }
  };

  private async begin(title: string | undefined): Promise<{ meetingId: string }> {
    const { micFellBack, ...sources } = await resolveSources(this.helper, this.sources.read());
    const meeting = await this.library.createMeeting({
      title: title ?? 'Meeting',
      source: 'recorded',
      status: 'recording',
      buildVoiceProfiles: this.buildVoiceProfiles(),
    });
    this.health = { level: 'ok', warnings: [], diskFreeBytes: 0 };
    this.writeErrors.clear();
    this.deadStreams.clear();
    this.blockedTracks.clear();
    this.pauseSpans = [];
    this.micSilence.reset();
    this.watchMeetingApp(sources.source);
    this.state = {
      ...IDLE,
      meetingId: meeting.id,
      privacyBannerRequired: await this.shouldShowPrivacyBanner().catch(() => true),
    };
    if (micFellBack) {
      this.warn(
        {
          kind: 'deviceChanged',
          track: 'microphone',
          message: 'The chosen microphone is not connected, so the system default is recording.',
        },
        'warning',
      );
    }
    // A function is read per recording, so a changed setting applies to the next one.
    const liveSetup = typeof this.liveSetup === 'function' ? this.liveSetup() : this.liveSetup;
    this.live = liveSetup
      ? new LiveCaptureSession(this.library, meeting.id, this.emit, liveSetup)
      : null;
    // Prebind every Windows restart endpoint before the first helper launches.
    if (process.platform === 'win32') await this.live?.prepareWindowsPipes();
    const session = new RecordingSession({
      launch: () => {
        let exited = false;
        const windows = process.platform === 'win32';
        const args = windows
          ? (this.live?.startWindowsHelper(() => exited || this.state.status === 'stopping') ?? [])
          : [];
        const adapter = new ProcessAdapter(
          this.helper,
          args,
          windows ? undefined : this.live?.startHelper(),
        );
        if (windows) {
          adapter.onExit(() => {
            exited = true;
          });
        }
        adapter.onEvent((event) => {
          // The activity-only meetingSilent event has no samples to verify digital silence.
          if (event.type === 'meter') {
            // A stopped stream also reads -100 here, so only sound is taken from the meter.
            if (event.micDb > -100) this.micLevel(event.micDb, Date.now());
            this.emit('levelMeter', { micDb: event.micDb, meetingDb: event.meetingDb });
          } else if (event.type === 'health') {
            this.micLevel(event.micDb, Date.now());
          } else if (event.type === 'sourceChanged') {
            // Only a closed app carries `alive`; a source switch sends the event without it.
            if (event.alive === false) this.meetingAppExited();
          } else if (event.type === 'writeError') {
            this.writeError(event.track);
          } else if (event.type === 'streamDead' || event.type === 'serviceRestarted') {
            this.streamDead(event.track);
          } else if (event.type === 'streamReopened') {
            // A blocked track is reopened every few seconds, so a reopen alone does not clear its warning.
            this.deadStreams.delete(event.track);
            this.clearWarning(
              (w) =>
                w.track === event.track &&
                (w.message === streamDeadMessage(event.track) ||
                  w.message === trackMissingMessage(event.track)),
            );
          } else if (event.type === 'permissionLost') {
            this.permissionLost(event.track);
          } else if (event.type === 'permissionRestored') {
            this.blockedTracks.delete(event.track);
            this.clearWarning((w) => w.kind === 'permissionLost' && w.track === event.track);
          }
        });
        return adapter;
      },
      onStateChanged: (status, pauseReason, atNs) => {
        if (status === 'idle') return;
        const changed = this.state.status !== status;
        this.update({ status, pauseReason }, atNs);
        if (changed && status === 'recording') {
          void this.library.updateMeeting(meeting.id, { status }).catch((error: unknown) => {
            this.library.logger.log('error', 'recording-status-save-failed', errorFields(error));
          });
        }
      },
      onTrackMissing: (track) => {
        if (track === 'meeting' && this.meetingAppClosed) return;
        this.warn({ kind: 'audioMissing', track, message: trackMissingMessage(track) }, 'warning');
      },
      onEnded: (end) => {
        this.finishing = this.finish(meeting.id, end)
          .catch((error: unknown) => {
            this.library.logger.log('error', 'recording-finish-failed', errorFields(error));
          })
          .finally(() => {
            this.finishing = null;
          });
      },
      newCommandId: randomUUID,
    });
    this.session = session;
    try {
      await session.start({
        name: 'open',
        sessionId: meeting.id,
        outputDir: dirname(this.library.meetingPaths(meeting.id).audio),
        echoCancellation: this.echoCancellation(),
        ...sources,
      });
    } catch (failure) {
      if (this.session === session) await this.closeFailedStart(meeting.id);
      throw failure;
    }
    this.lastTick = Date.now();
    this.nextDiskCheck = this.lastTick + DISK_CHECK_MS;
    void this.checkDisk(meeting.id);
    this.ticker = setInterval(() => this.tick(), 1000);
    return { meetingId: meeting.id };
  }

  /** A meeting with no audio stays listed as recovered, so nothing a worker saved is lost. */
  private async closeFailedStart(meetingId: string): Promise<void> {
    const audio = this.library.meetingPaths(meetingId).audio;
    const sealed = await sealAudio(
      audio,
      async () => lockHeld(this.helper, join(audio, 'writer.lock')),
      lateStartNsFor(process.platform),
    );
    // A worker still holding the lock leaves this row for recovery at the next launch.
    if (sealed.outcome === 'writerAlive') return;
    await this.library.updateMeeting(meetingId, {
      status: sealed.outcome,
      durationMs: Math.round(sealed.endNs / 1e6),
    });
    this.queueSilenceScan(audio);
  }

  /**
   * Idle: saves the choice. Recording or paused: switches one source live, and saves it only after
   * the helper confirms. See `docs/plans/switch-sources-while-recording.md`.
   */
  private select = async (selection: SourceSelection): Promise<void> => {
    const current = this.sources.read();
    const micChanged = selection.micDeviceId !== current.micDeviceId;
    const appChanged = selection.meetingAppId !== current.meetingAppId;
    if (!micChanged && !appChanged) return;
    if (!this.session && !this.starting) {
      this.sources.save(selection);
      return;
    }
    const conflict = (message: string) => new ContractError({ code: 'conflict', message });
    const session = this.session;
    if (this.starting || !session) {
      throw conflict('Stop the recording to change the meeting app or microphone.');
    }
    if (micChanged && appChanged) {
      throw conflict('Change the microphone and the meeting app one at a time while recording.');
    }
    if (this.switching) throw conflict('Still switching. Try again in a moment.');
    this.switching = true;
    try {
      const resolved = await resolveSources(this.helper, selection);
      if (this.session !== session) throw conflict('Not recording.');
      let change: Parameters<RecordingSession['switchSource']>[0];
      if (micChanged) {
        if (resolved.micFellBack) throw conflict('That microphone is not available.');
        change = { mic: resolved.mic };
      } else {
        if (Array.isArray(resolved.source) && resolved.source.includes(-1)) {
          throw conflict('That app is not playing audio yet.');
        }
        change = {
          source: resolved.source,
          ...(resolved.followApp ? { followApp: resolved.followApp } : {}),
        };
      }
      const what = micChanged ? 'microphone' : 'meeting app';
      const ack = await session.switchSource(change).catch((failure: unknown) => {
        if (failure instanceof ContractError) throw failure;
        throw conflict(`Could not switch the ${what}. Still recording with the previous one.`);
      });
      if (!ack.ok) {
        throw conflict(`Could not switch the ${what}. Still recording with the previous one.`);
      }
      this.sources.save(selection);
      if (micChanged) {
        this.micSilence.reset();
        this.clearWarning((w) => w.kind === 'micSilent');
      } else {
        this.watchMeetingApp(resolved.source);
        this.clearWarning((w) => w.kind === 'meetingAppExited');
      }
      this.warn(
        {
          kind: 'deviceChanged',
          track: micChanged ? 'microphone' : 'meeting',
          message: `Switched the ${what}. Up to a second of audio may be missing.`,
        },
        this.health?.level ?? 'ok',
      );
    } finally {
      this.switching = false;
    }
  };

  private snapshot = async (): Promise<RecordingSnapshot> => ({
    state: this.state,
    pauseSpans: [...this.pauseSpans],
    health: this.health,
    transcription: null,
  });

  private require(): RecordingSession {
    if (!this.session) throw new ContractError({ code: 'conflict', message: 'Not recording.' });
    return this.session;
  }

  /** Includes pending Start and Stop cleanup, before meeting metadata catches up. */
  isBusy(): boolean {
    return this.session !== null || this.starting || this.finishing !== null;
  }

  get handlers(): CallHandlers {
    return {
      startRecording: (request) => this.start(request as { title?: string }),
      pauseRecording: () => this.require().pause(),
      resumeRecording: () => this.require().resume(),
      stopRecording: () => this.require().stop(),
      getRecordingSnapshot: this.snapshot,
      listInputDevices: () => listInputDevices(this.helper),
      listMeetingApps: () => listMeetingApps(this.helper, this.sources.read().meetingAppId),
      selectSources: (request) => this.select(request as SourceSelection),
      startAudioCheck: (request) =>
        this.micCheck.start((request as { sources: SourceSelection }).sources),
      stopAudioCheck: async () => this.micCheck.stop('stopped'),
    };
  }

  /** Quitting mid-recording stops it cleanly rather than leaving it to recovery. */
  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    this.silenceQueue.length = 0;
    this.silenceScheduled.clear();
    this.activeSilenceScan?.abort();
    this.micCheck.stop('stopped');
    await this.session?.stop();
    await this.finishing;
    await this.silenceScan;
    await this.live?.stop();
    this.live = null;
  }
}
