import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { readdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import {
  errorFields,
  finalPassSpeakerIds,
  type Library,
  type ModelReplacement,
  type Segment,
  type Speaker,
  type TranscriptFile,
} from '@scrb/storage';
import {
  correctImportedChunkTiming,
  importAudioFile,
  isMicVoiceId,
  runFinalPass,
  toolsIn,
  YOU_ID,
  type FinalPassDiagnostics,
  type FinalTranscript,
  type ImportResult,
  type Progress,
  type ImportPhase,
  type FinalPhase,
  type ModelPaths,
  type ToolPaths,
  type TrackInput,
} from '@scrb/transcription';
import type { SealedTrack, TrackName } from './recovery.ts';
import {
  startProfileMatching,
  type ProfileMatchingJob,
  type ProfileAssignmentEdit,
} from './profile-matching.ts';
import { prepareFinalVoices } from './voices.ts';
import { jobVocabularyHint } from './vocabulary-hints.ts';
import type { LargeModelGate } from './large-model-gate.ts';

export { YOU_ID };
export type { ImportResult, ImportPhase, Progress } from '@scrb/transcription';

const NS_PER_MS = 1e6;

const TRACK_KINDS: readonly (readonly [TrackName, TrackInput['kind']])[] = [
  ['microphone', 'mic'],
  ['meeting', 'meeting'],
];

export const MISSING_TOOLS_MESSAGE =
  'Transcription could not run because its tools or models are missing. Your audio is saved.';
export const WORKER_FAILED_MESSAGE =
  'Transcription stopped because of an error. Your audio is saved.';
export const NOT_ENABLED_MESSAGE =
  'Transcription was interrupted and is not turned on in this build. Your audio is saved.';

/** User edits on mic voices or mic words (rename, merge, reassign, split override). */
export function hasMicEdits(t: TranscriptFile | null): boolean {
  if (!t) return false;
  return (
    t.speakers.some((s) => isMicVoiceId(s.id) && (s.userNamed || s.mergedInto !== null)) ||
    t.speakerOverrides.some((o) => o.track === 'microphone' || isMicVoiceId(o.speakerId))
  );
}

export class FinalPassUnavailableError extends Error {
  override readonly name = 'FinalPassUnavailableError';
}

/** What the queue needs from the transcription package. Must leave the audio folder unchanged. */
export type RunFinalPass = (input: {
  tracks: TrackInput[];
  workDir: string;
  /** Finished stages are kept here, so a stopped pass repeats only the stage it was in. */
  progressDir?: string;
  signal: AbortSignal;
  vocabularyHint?: string;
  /** The saved transcript has user edits on mic voices: keep them, skip mic separation. */
  micEdited?: boolean;
  onEmbeddingModel?: (path: string) => void;
  onDiagnostics?: (fields: FinalPassDiagnostics) => void;
  /** Error code only, never a path: the scratch directory could not be removed. */
  onScratchLeft?: (code: string) => void;
  onProgress?: (progress: Progress<FinalPhase>) => void;
}) => Promise<FinalTranscript>;

/** Progress of one meeting's pass, as the queue reports it. */
export interface FinalPassReport {
  meetingId: string;
  stage: 'queued' | 'transcribing' | 'diarizing' | 'finishing';
  /** 0 to 1 across the whole pass; never decreases within one pass. */
  fraction: number;
  startedAt: string;
}

/** Share of the pass each phase takes, from the 13-minute owner run: transcription dominates. */
const PHASE_SPAN: Record<FinalPhase, readonly [FinalPassReport['stage'], number, number]> = {
  assembling: ['transcribing', 0, 0.05],
  transcribing: ['transcribing', 0.05, 0.8],
  diarizing: ['diarizing', 0.8, 0.97],
  done: ['finishing', 0.97, 0.97],
};

/** Maps a phase and its own 0..1 fraction to a stage and a fraction of the whole pass. */
export function overallProgress(
  phase: FinalPhase,
  fraction: number,
): { stage: FinalPassReport['stage']; fraction: number } {
  const [stage, from, to] = PHASE_SPAN[phase];
  const within = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0));
  return { stage, fraction: from + (to - from) * within };
}

/** Tracks with audio, in the form the final pass reads. Throws on a damaged `chunks.json`. */
export function sealedTracks(audioDir: string): TrackInput[] {
  return TRACK_KINDS.flatMap(([track, kind]) => {
    const folder = join(audioDir, track);
    const path = join(folder, 'chunks.json');
    if (!existsSync(path)) return [];
    const { chunks } = JSON.parse(readFileSync(path, 'utf8')) as SealedTrack;
    if (chunks.length === 0) return [];
    return [
      {
        kind,
        source: {
          chunks: chunks.map((chunk) => ({
            path: join(folder, chunk.file),
            startMs: chunk.startNs / NS_PER_MS,
            durationMs: (chunk.endNs - chunk.startNs) / NS_PER_MS,
          })),
        },
      },
    ];
  });
}

/** Maps a finished pass to the transcript layer. Each turn has one speaker, so one track. */
export function toModelReplacement(transcript: FinalTranscript): ModelReplacement {
  const segments: Segment[] = transcript.turns.map((turn) => {
    const words = transcript.words.slice(turn.firstWord, turn.firstWord + turn.wordCount);
    return {
      id: randomUUID(),
      speakerId: turn.speakerId,
      track: words[0]?.track === 'mic' ? 'microphone' : 'meeting',
      pass: 'final',
      words: words.map(({ text, startMs, endMs }) => ({
        id: randomUUID(),
        text,
        startMs,
        endMs,
      })),
    };
  });
  const labels = new Map(transcript.speakers.map(({ id, label }) => [id, label]));
  // With no diarization result the pass still gives every meeting word a fallback speaker.
  for (const { speakerId } of segments) {
    if (!labels.has(speakerId)) labels.set(speakerId, `Speaker ${labels.size + 1}`);
  }
  const speakers: Speaker[] = [...labels].map(([id, label]) => ({
    id,
    label,
    name: null,
    profileId: null,
    userNamed: false,
    mergedInto: null,
  }));
  return { segments, speakers };
}

const FINAL_PASS_TOOLS = ['ffmpeg', 'whisperCli', 'sherpaSidecar'] as const;
const FINAL_PASS_MODELS = ['speechFinal', 'vad', 'segmentation', 'embedding'] as const;

interface FinalPassConfig {
  tools: Partial<ToolPaths>;
  models: Partial<ModelPaths>;
  whisper?: unknown;
}

function configuredWhisperUseGpu(config: unknown): boolean | undefined {
  if (config === null || typeof config !== 'object' || Array.isArray(config)) {
    throw new FinalPassUnavailableError('config must be an object');
  }
  const whisper = (config as Record<string, unknown>)['whisper'];
  if (whisper === undefined) return undefined;
  if (whisper === null || typeof whisper !== 'object' || Array.isArray(whisper)) {
    throw new FinalPassUnavailableError('config whisper must be an object');
  }
  const useGpu = (whisper as Record<string, unknown>)['useGpu'];
  if (useGpu === undefined) return undefined;
  if (typeof useGpu !== 'boolean') {
    throw new FinalPassUnavailableError('config whisper.useGpu must be a boolean');
  }
  return useGpu;
}

async function loadSetup(
  configPath: string,
  includeWhisperSettings = false,
): Promise<{ tools: ToolPaths; models: ModelPaths; useGpu?: boolean; apmFilter?: string }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(configPath, 'utf8')) as unknown;
  } catch (error) {
    throw new FinalPassUnavailableError('config unreadable', { cause: error });
  }
  const useGpu = includeWhisperSettings ? configuredWhisperUseGpu(parsed) : undefined;
  const config = parsed as FinalPassConfig;
  const tools = config.tools ?? {};
  const models = config.models ?? {};
  const paths = [
    ...FINAL_PASS_TOOLS.map((key) => tools[key]),
    ...FINAL_PASS_MODELS.map((key) => models[key]),
  ];
  const missing = paths.filter((path) => !path || !existsSync(path));
  if (missing.length > 0) throw new FinalPassUnavailableError(`${missing.length} paths missing`);
  const apmFilter = (tools as Record<string, unknown>)['apmFilter'];
  return {
    tools: toolsIn('', tools),
    models: models as ModelPaths,
    ...(useGpu === undefined ? {} : { useGpu }),
    ...(typeof apmFilter === 'string' && apmFilter ? { apmFilter } : {}),
  };
}

/** Imports never publish partial results; the library owns the final meeting commit. */
export function createConfiguredImportRunner(configPath: string) {
  return async (input: {
    sourcePath: string;
    meetingDir: string;
    signal: AbortSignal;
    vocabularyHint?: string;
    onEmbeddingModel?: (path: string) => void;
    onProgress: (progress: Progress<ImportPhase>) => void;
  }): Promise<ImportResult> => {
    const { tools, models } = await loadSetup(configPath);
    input.onEmbeddingModel?.(models.embedding);
    if (!existsSync(tools.ffprobe)) throw new FinalPassUnavailableError('ffprobe is missing');
    return importAudioFile({
      ...input,
      tools,
      transcribe: {
        models,
        ...(input.vocabularyHint ? { vocabularyHint: input.vocabularyHint } : {}),
      },
    });
  };
}

/**
 * Echo removal is opt-in (SCRB_ECHO_REMOVAL=1) until speech preservation is proven on real audio
 * (docs/plans/windows-mic-echo-aec-detector-20261130.md).  Then it also follows the saved Echo
 * cancellation setting, is off for the Studio preset's bypass, and runs on Windows only, the one
 * platform that packages the helper.
 */
export function echoRemovalWanted(
  audio: { echoCancellation: boolean; bypassSystemInputProcessing: boolean },
  env: Record<string, string | undefined> = process.env,
  platform: string = process.platform,
): boolean {
  return (
    platform === 'win32' &&
    env['SCRB_ECHO_REMOVAL'] === '1' &&
    audio.echoCancellation &&
    !audio.bypassSystemInputProcessing
  );
}

/**
 * Automatic gain control evens out the level of a disposable copy of the mic track before the final
 * pass transcribes it (measured in PR #752 and confirmed in PR #756 on public AMI audio). It follows
 * the saved setting on Windows and macOS, the platforms whose packages ship the helper.
 */
export function gainControlWanted(
  audio: { automaticGainControl: boolean },
  platform: string = process.platform,
): boolean {
  return (platform === 'win32' || platform === 'darwin') && audio.automaticGainControl;
}

/** The helper settings for gain control alone: no noise suppression, no echo cancellation. */
export const GAIN_CONTROL_ONLY = {
  noiseSuppression: 'off',
  echoCancellation: false,
  autoGain: true,
} as const;

/** Benchmark-measured settings for one final pass; every field is optional. */
export interface FinalPassTuning {
  useGpu?: boolean;
  sherpaThreads?: number;
}

/**
 * The real final pass, set up from a JSON file holding `tools` and `models` paths. The file is
 * read for each meeting, so a missing tool fails that meeting and not the app.
 */
export function createFinalPassRunner(
  configPath: string,
  getThreads?: () => number | undefined,
  /** True when echo removal is switched on; it also needs `tools.apmFilter` in the config. */
  echoRemovalEnabled?: () => boolean,
  /**
   * Measured settings from the benchmark. An explicit `whisper.useGpu` in the config file still
   * wins over `useGpu` here.
   */
  getTuning?: () => FinalPassTuning | undefined,
  /** Outcome only (applied or why not): no audio, text or paths. */
  onEchoRemoval?: (r: { applied: boolean; bypassReason?: string }) => void,
  /** True when gain control is switched on; it also needs `tools.apmFilter` in the config. */
  gainControlEnabled?: () => boolean,
  /** Outcome only (filtered or why not): no audio, text or paths. */
  onGainControl?: (r: { filtered: boolean; bypassReason?: string }) => void,
): RunFinalPass {
  return async ({
    tracks,
    workDir,
    progressDir,
    signal,
    vocabularyHint: hint,
    micEdited,
    onEmbeddingModel,
    onDiagnostics,
    onScratchLeft,
    onProgress,
  }) => {
    const { tools, models, useGpu: configuredGpu, apmFilter } = await loadSetup(configPath, true);
    const threads = getThreads?.();
    const tuning = getTuning?.();
    const useGpu = configuredGpu ?? tuning?.useGpu;
    const wanted = echoRemovalEnabled?.() === true;
    if (wanted && apmFilter === undefined)
      onEchoRemoval?.({ applied: false, bypassReason: 'helper-missing' });
    const echoRemoval = wanted && apmFilter !== undefined;
    const gainWanted = gainControlEnabled?.() === true;
    if (gainWanted && apmFilter === undefined)
      onGainControl?.({ filtered: false, bypassReason: 'helper-missing' });
    const gainControl = gainWanted && apmFilter !== undefined;
    onEmbeddingModel?.(models.embedding);
    return runFinalPass({
      tools,
      models,
      tracks,
      workDir,
      ...(progressDir ? { progressDir } : {}),
      signal,
      ...(useGpu === undefined ? {} : { useGpu }),
      ...(threads ? { threads } : {}),
      ...(tuning?.sherpaThreads ? { sherpaThreads: tuning.sherpaThreads } : {}),
      ...(hint ? { vocabularyHint: hint } : {}),
      ...(micEdited ? { micEdited } : {}),
      ...(echoRemoval
        ? {
            echoRemoval: {
              helperPath: apmFilter,
              ...(onEchoRemoval ? { onResult: onEchoRemoval } : {}),
            },
          }
        : {}),
      ...(gainControl
        ? {
            noiseFilter: {
              helperPath: apmFilter,
              settings: { ...GAIN_CONTROL_ONLY },
              ...(onGainControl ? { onResult: onGainControl } : {}),
            },
          }
        : {}),
      ...(onDiagnostics ? { onDiagnostics } : {}),
      ...(onScratchLeft ? { onScratchLeft } : {}),
      ...(onProgress ? { onProgress } : {}),
    });
  };
}

function finalPassDir(library: Library, meetingId: string): string {
  return join(library.meetingCache(meetingId), 'final-pass');
}

/** Holds transcript text and voice data, so it goes as soon as the pass succeeds or fails. */
function finalPassProgressDir(library: Library, meetingId: string): string {
  return join(library.meetingCache(meetingId), PROGRESS_DIR);
}

const PROGRESS_DIR = 'final-pass-progress';
const SCRATCH_ATTEMPTS = 3;
const SCRATCH_RETRY_MS = 250;

/**
 * Removes one meeting's scratch directory, trying a few times for a briefly locked file (Windows).
 * A directory that stays behind is logged with its error code only and swept on the next start.
 */
export async function removeScratchDir(
  library: Library,
  meetingId: string,
  dir: string,
  remove: (path: string) => Promise<void> = (path) => rm(path, { recursive: true, force: true }),
  retryMs = SCRATCH_RETRY_MS,
): Promise<boolean> {
  let code = 'unknown';
  for (let attempt = 1; attempt <= SCRATCH_ATTEMPTS; attempt += 1) {
    try {
      await remove(dir);
      return true;
    } catch (error) {
      const found = (error as { code?: unknown } | null)?.code;
      code = typeof found === 'string' ? found : 'unknown';
      if (attempt < SCRATCH_ATTEMPTS) await new Promise((r) => setTimeout(r, retryMs));
    }
  }
  library.logger.log('warn', 'final-pass-scratch-left', {
    meetingId,
    code,
    attempts: SCRATCH_ATTEMPTS,
  });
  return false;
}

/** At start no pass is running, so every leftover scratch directory (except resumed ones) is debt. */
export async function sweepFinalPassScratch(
  library: Library,
  skip: ReadonlySet<string>,
  remove: (path: string) => Promise<void> = (path) => rm(path, { recursive: true, force: true }),
): Promise<void> {
  let names: string[];
  try {
    names = await readdir(library.paths.cache);
  } catch {
    return;
  }
  for (const name of names) {
    if (skip.has(name)) continue;
    for (const leftover of ['final-pass', PROGRESS_DIR]) {
      try {
        await remove(join(library.paths.cache, name, leftover));
      } catch (error) {
        const found = (error as { code?: unknown } | null)?.code;
        library.logger.log('warn', 'final-pass-scratch-left', {
          meetingId: name,
          code: typeof found === 'string' ? found : 'unknown',
          stage: 'sweep',
        });
      }
    }
  }
}

/** Runs final passes one at a time, so only one large model is ever loaded. */
export class FinalPassQueue {
  private waiting: string[] = [];
  private readonly active = new Set<string>();
  private readonly latest = new Map<string, FinalPassReport>();
  private running: Promise<void> | null = null;
  private closing = false;
  private readonly abort = new AbortController();
  /** True while a recording is active: no pass runs, and the one in flight is deferred. */
  private paused = false;
  private resumeWaiters: (() => void)[] = [];
  /** Cancels only the pass now running, so shutdown and deferral stay distinguishable. */
  private current: { meetingId: string; abort: AbortController; committed: boolean } | null = null;

  constructor(
    private readonly library: Library,
    private readonly run: RunFinalPass,
    private readonly modelGate?: LargeModelGate,
    private readonly startMatching = startProfileMatching,
    private readonly onProfileAssignment?: (before: TranscriptFile, after: TranscriptFile) => void,
    private readonly onProgress?: (report: FinalPassReport) => void,
    /** Called once the meeting is ready; must not block and its failure never fails the pass. */
    private readonly onReady?: (meetingId: string) => void,
    private readonly fingerprint?: (path: string) => Promise<string>,
  ) {}

  enqueue(meetingId: string): void {
    if (this.closing) return;
    this.active.add(meetingId);
    this.waiting.push(meetingId);
    this.running ??= this.drain();
  }

  /** True from enqueue until the pass and its optional speaker matching have finished. */
  isBusy(meetingId: string): boolean {
    return this.active.has(meetingId);
  }

  /** The latest report of a queued or running pass; undefined once it has ended, so never stale. */
  currentProgress(meetingId: string): FinalPassReport | undefined {
    return this.latest.get(meetingId);
  }

  /** True while any meeting is queued or running. */
  hasWork(): boolean {
    return this.active.size > 0;
  }

  /** Resolves once nothing is queued or running. */
  async idle(): Promise<void> {
    await this.running;
  }

  /**
   * A recording is starting. Capture is never delayed for background work, so the pass in flight
   * is stopped (its helper is killed, which frees its memory) and goes back to the front of the
   * queue, and nothing starts until `resumeAfterRecording`. A pass already writing its result
   * finishes first, because that step is short and must not be cut in half.
   */
  pauseForRecording(): void {
    this.paused = true;
    const job = this.current;
    if (job && !job.committed) job.abort.abort();
  }

  /** The recording has ended and sealed; deferred and waiting passes run again. */
  resumeAfterRecording(): void {
    this.paused = false;
    const waiters = this.resumeWaiters;
    this.resumeWaiters = [];
    for (const wake of waiters) wake();
  }

  /** Stops the workers. Unfinished meetings keep their status and run on the next launch. */
  async shutdown(): Promise<void> {
    this.closing = true;
    this.waiting = [];
    this.active.clear();
    this.latest.clear();
    this.abort.abort();
    this.resumeAfterRecording();
    await this.running;
  }

  private async drain(): Promise<void> {
    for (let id = this.waiting.shift(); id !== undefined; id = this.waiting.shift()) {
      while (this.paused && !this.closing) {
        await new Promise<void>((resolve) => this.resumeWaiters.push(resolve));
      }
      if (this.closing) {
        this.active.delete(id);
        continue;
      }
      let deferred = false;
      try {
        deferred = (await this.process(id)) === 'deferred';
      } finally {
        if (!deferred) this.active.delete(id);
      }
      // The meeting keeps its `finalPassRunning` status; it is next in line after the recording.
      if (deferred && !this.closing) this.waiting.unshift(id);
    }
    this.running = null;
  }

  private async process(meetingId: string): Promise<'done' | 'deferred'> {
    const running = { meetingId, abort: new AbortController(), committed: false };
    this.current = running;
    // Cancelled by shutdown or by a recording starting; `committed` ends the second kind.
    const signal = AbortSignal.any([this.abort.signal, running.abort.signal]);
    const workDir = finalPassDir(this.library, meetingId);
    const progressDir = finalPassProgressDir(this.library, meetingId);
    const forgetProgress = () => removeScratchDir(this.library, meetingId, progressDir);
    let matching: ProfileMatchingJob | undefined;
    try {
      matching = this.startMatching(this.library);
    } catch {
      this.library.logger.log('warn', 'profile-matching-skipped', { reason: 'snapshot-failed' });
    }
    let transcript: FinalTranscript | undefined;
    let modelPath: string | undefined;
    const startedAt = new Date().toISOString();
    let outcome: 'done' | 'deferred' = 'done';
    let reporting = true;
    let last = 0;
    const report = (stage: FinalPassReport['stage'], fraction: number): void => {
      if (!reporting || signal.aborted) return;
      last = Math.max(last, Math.min(1, fraction));
      const progress = { meetingId, stage, fraction: last, startedAt };
      this.latest.set(meetingId, progress);
      try {
        this.onProgress?.(progress);
      } catch {
        // Progress is advisory; a failing listener must not fail the pass.
      }
    };
    try {
      report('queued', 0);
      // An import made before chunks were placed by decoded length would put its audio off the words.
      await correctImportedChunkTiming(
        join(this.library.meetingPaths(meetingId).audio, 'meeting'),
      ).catch(() => false);
      const tracks = sealedTracks(this.library.meetingPaths(meetingId).audio);
      // A re-run whose audio vanished must not report success over the old transcript.
      if (tracks.length === 0 && (await this.library.getMeeting(meetingId)).statusBeforeReprocess) {
        throw new Error('No readable sealed tracks');
      }
      if (tracks.length > 0) {
        const micEdited = hasMicEdits(
          await this.library.readTranscript(meetingId).catch(() => null),
        );
        const job = () => {
          // Shutdown or a recording starting during any await before this point must not start a worker that nothing will stop.
          signal.throwIfAborted();
          return this.run({
            tracks,
            workDir,
            progressDir,
            signal,
            vocabularyHint: jobVocabularyHint(this.library.vocabulary.enabledTerms()),
            micEdited,
            onEmbeddingModel: (path) => {
              modelPath = path;
            },
            onDiagnostics: (fields) =>
              this.library.logger.log('info', 'final-pass-speakers', { ...fields }),
            onScratchLeft: (code) =>
              this.library.logger.log('warn', 'final-pass-scratch-left', { meetingId, code }),
            onProgress: ({ phase, fraction }) => {
              const next = overallProgress(phase, fraction);
              report(next.stage, next.fraction);
            },
          });
        };
        transcript = this.modelGate ? await this.modelGate.run(job, signal) : await job();
        signal.throwIfAborted();
        const incoming = toModelReplacement(transcript);
        const voices = await prepareFinalVoices(
          this.library,
          meetingId,
          transcript,
          modelPath,
          this.fingerprint,
        );
        signal.throwIfAborted();
        // No await since the check above: from here the result is written and a recording no longer
        // cancels this pass, so a transcript is never half published. Shutdown still can, after.
        running.committed = true;
        const saved = await this.library.applyFinalPass(meetingId, incoming, voices);
        const ids = finalPassSpeakerIds(incoming, saved);
        transcript = {
          ...transcript,
          speakers: transcript.speakers.flatMap((speaker) => {
            const id = ids.get(speaker.id);
            return id === undefined ? [] : [{ ...speaker, id }];
          }),
        };
      }
      this.abort.signal.throwIfAborted();
      await this.library.updateMeeting(meetingId, {
        status: 'ready',
        transcriptionFailure: null,
        statusBeforeReprocess: null,
      });
      await forgetProgress();
      try {
        this.onReady?.(meetingId);
      } catch {
        // A follow-up such as a title must never fail a finished pass.
      }
      report('finishing', 1);
      if (transcript && matching) {
        let edit: ProfileAssignmentEdit | undefined;
        try {
          edit = await matching(meetingId, transcript, modelPath, this.abort.signal);
        } catch {
          this.library.logger.log('warn', 'profile-matching-skipped', {
            reason: 'optional-failure',
          });
        }
        if (edit && this.onProfileAssignment) {
          try {
            this.onProfileAssignment(edit.before, edit.after);
          } catch {
            this.library.logger.log('warn', 'profile-matching-notification-failed', {});
          }
        }
      }
    } catch (error) {
      reporting = false;
      if (this.abort.signal.aborted) return 'done';
      // A recording started: not a failure. The scratch files go in `finally`, nothing was published.
      if (running.abort.signal.aborted && !running.committed) outcome = 'deferred';
      else {
        // A retry starts clean, so a bad saved stage cannot fail the meeting again and again.
        await forgetProgress();
        await this.fail(meetingId, error);
      }
    } finally {
      reporting = false;
      this.current = null;
      this.latest.delete(meetingId);
      await removeScratchDir(this.library, meetingId, workDir);
    }
    if (outcome === 'deferred' && !this.closing) {
      const queued: FinalPassReport = { meetingId, stage: 'queued', fraction: 0, startedAt };
      this.latest.set(meetingId, queued);
      try {
        this.onProgress?.(queued);
      } catch {
        // Progress is advisory.
      }
    }
    return outcome;
  }

  private async fail(meetingId: string, error: unknown): Promise<void> {
    this.library.logger.log('error', 'final-pass-failed', { meetingId, ...errorFields(error) });
    try {
      const { statusBeforeReprocess } = await this.library.getMeeting(meetingId);
      // A failed re-run of a finished meeting must not hide its good transcript.
      await this.library.updateMeeting(
        meetingId,
        statusBeforeReprocess
          ? {
              status: statusBeforeReprocess,
              transcriptionFailure: null,
              statusBeforeReprocess: null,
            }
          : {
              status: 'transcriptionFailed',
              transcriptionFailure:
                error instanceof FinalPassUnavailableError
                  ? MISSING_TOOLS_MESSAGE
                  : WORKER_FAILED_MESSAGE,
            },
      );
    } catch (saveError) {
      // The status stays `finalPassRunning`, so the pass is tried again on the next launch.
      this.library.logger.log('error', 'final-pass-status-failed', {
        meetingId,
        ...errorFields(saveError),
      });
    }
  }
}

/** Picks up passes a quit or crash cut short. With no queue, ends them so none spins forever. */
export async function resumeFinalPasses(
  library: Library,
  queue: FinalPassQueue | null,
): Promise<void> {
  await sweepFinalPassScratch(library, new Set(library.openReport.interruptedFinalPasses));
  for (const meetingId of library.openReport.interruptedFinalPasses) {
    if (queue) queue.enqueue(meetingId);
    else {
      await rm(finalPassDir(library, meetingId), { recursive: true, force: true });
      await rm(finalPassProgressDir(library, meetingId), { recursive: true, force: true });
      const { statusBeforeReprocess } = await library.getMeeting(meetingId);
      await library.updateMeeting(
        meetingId,
        statusBeforeReprocess
          ? {
              status: statusBeforeReprocess,
              transcriptionFailure: null,
              statusBeforeReprocess: null,
            }
          : { status: 'transcriptionFailed', transcriptionFailure: NOT_ENABLED_MESSAGE },
      );
    }
  }
}
