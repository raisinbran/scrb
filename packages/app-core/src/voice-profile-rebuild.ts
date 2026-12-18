import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  assembleChunks,
  embeddingSpans,
  SherpaWorker,
  toolsIn,
  type FinalSpeaker,
  type ModelPaths,
  type ToolPaths,
  type TrackInput,
} from '@scrb/transcription';
import type { Library, TranscriptFile, VoicesFile } from '@scrb/storage';
import { sealedTracks } from './final-pass.ts';
import { APPROVED_EMBEDDING_SHA256, hashModel } from './profile-matching.ts';
import { finalVoicesFile } from './voices.ts';
import type { LargeModelGate } from './large-model-gate.ts';

export interface VoiceProfileRebuildResult {
  rebuilt: number;
  skippedExisting: number;
  skippedMissingAudio: number;
  noUsableSpans: number;
  incompatibleOrCorrupt: number;
  failed: number;
  skippedDisabled: number;
  skippedRunning: number;
  outcomes: { meetingId: string; status: VoiceProfileRebuildStatus }[];
}

export type VoiceProfileRebuildStatus =
  | 'rebuilt'
  | 'noUsableSpans'
  | 'incompatibleOrCorrupt'
  | 'failed'
  | 'skippedExisting'
  | 'skippedMissingAudio'
  | 'skippedDisabled'
  | 'skippedRunning';

export interface VoiceProfileEmbeddingInput {
  meetingId: string;
  transcript: TranscriptFile;
  tracks: TrackInput[];
  workDir: string;
  signal: AbortSignal;
}

export type VoiceProfileEmbeddingRunner = (
  input: VoiceProfileEmbeddingInput,
) => Promise<FinalSpeaker[]>;

export interface VoiceProfileRebuildOptions {
  enabled: () => boolean;
  signal?: AbortSignal;
  fingerprint?: (path: string, signal?: AbortSignal) => Promise<string>;
  modelGate?: LargeModelGate;
}

const activeRebuilds = new WeakMap<Library, Set<string>>();

interface AudioFileIdentity {
  path: string;
  dev: string;
  ino: string;
  size: string;
  birthtimeNs: string;
  ctimeNs: string;
  mtimeNs: string;
}

async function identityForTracks(tracks: TrackInput[]): Promise<string | null> {
  const identities: {
    kind: string;
    chunks: (AudioFileIdentity & { startMs?: number; durationMs?: number })[];
  }[] = [];
  for (const track of tracks) {
    const chunks =
      'chunks' in track.source
        ? track.source.chunks
        : [{ path: track.source.wavPath, startMs: 0, durationMs: 0 }];
    const files: (AudioFileIdentity & { startMs?: number; durationMs?: number })[] = [];
    for (const chunk of chunks) {
      const path = resolve(chunk.path);
      let info;
      try {
        info = await stat(path, { bigint: true });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      }
      files.push({
        path,
        dev: String(info.dev),
        ino: String(info.ino),
        size: String(info.size),
        birthtimeNs: String(info.birthtimeNs),
        ctimeNs: String(info.ctimeNs),
        mtimeNs: String(info.mtimeNs),
        ...('startMs' in chunk ? { startMs: chunk.startMs } : {}),
        ...('durationMs' in chunk ? { durationMs: chunk.durationMs } : {}),
      });
    }
    identities.push({ kind: track.kind, chunks: files });
  }
  return createHash('sha256').update(JSON.stringify(identities)).digest('hex');
}

function abortable<T>(work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted();
  if (!signal) return work();
  return new Promise<T>((resolveResult, rejectResult) => {
    let settled = false;
    const finish = (callback: () => void) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', abort);
      callback();
    };
    const abort = () =>
      finish(() => rejectResult(signal.reason ?? new Error('Voice-profile rebuild cancelled.')));
    signal.addEventListener('abort', abort, { once: true });
    void work().then(
      (value) => finish(() => resolveResult(value)),
      (error: unknown) => finish(() => rejectResult(error)),
    );
    if (signal.aborted) abort();
  });
}

function fingerprintWithSignal(
  fingerprint: (path: string, signal?: AbortSignal) => Promise<string>,
  path: string,
  signal?: AbortSignal,
): Promise<string> {
  return abortable(() => fingerprint(path, signal), signal);
}

/** Builds missing meeting voice files only when called by an explicit app action. */
export async function rebuildMissingVoiceProfiles(
  library: Library,
  modelPath: string,
  embed: VoiceProfileEmbeddingRunner,
  options: VoiceProfileRebuildOptions,
): Promise<VoiceProfileRebuildResult> {
  const fingerprint = options.fingerprint ?? hashModel;
  const result: VoiceProfileRebuildResult = {
    rebuilt: 0,
    skippedExisting: 0,
    skippedMissingAudio: 0,
    noUsableSpans: 0,
    incompatibleOrCorrupt: 0,
    failed: 0,
    skippedDisabled: 0,
    skippedRunning: 0,
    outcomes: [],
  };
  const rows = library.listMeetings().filter((row) => row.status === 'ready');
  const record = (meetingId: string, status: VoiceProfileRebuildStatus) => {
    result.outcomes.push({ meetingId, status });
    if (status === 'rebuilt') result.rebuilt++;
    else if (status === 'noUsableSpans') result.noUsableSpans++;
    else if (status === 'incompatibleOrCorrupt') result.incompatibleOrCorrupt++;
    else if (status === 'failed') result.failed++;
    else if (status === 'skippedExisting') result.skippedExisting++;
    else if (status === 'skippedMissingAudio') result.skippedMissingAudio++;
    else if (status === 'skippedDisabled') result.skippedDisabled++;
    else if (status === 'skippedRunning') result.skippedRunning++;
  };
  if (!options.enabled()) {
    for (const row of rows) record(row.id, 'skippedDisabled');
    return result;
  }
  const active = activeRebuilds.get(library) ?? new Set<string>();
  activeRebuilds.set(library, active);
  const reserved: typeof rows = [];
  for (const row of rows) {
    if (active.has(row.id)) record(row.id, 'skippedRunning');
    else {
      active.add(row.id);
      reserved.push(row);
    }
  }
  if (reserved.length === 0) return result;
  const release = () => reserved.forEach((row) => active.delete(row.id));
  let modelStatus: 'approved' | 'incompatible' | 'failed' | undefined;
  try {
    for (const row of reserved) {
      options.signal?.throwIfAborted();
      if (!options.enabled()) {
        record(row.id, 'skippedDisabled');
        continue;
      }
      const workDir = join(library.meetingCache(row.id), `voice-profile-rebuild-${randomUUID()}`);
      try {
        const meeting = await library.getMeeting(row.id);
        if (meeting.status !== 'ready') continue;
        if (meeting.audioDeletedAt !== null) {
          record(row.id, 'skippedMissingAudio');
          continue;
        }
        let tracks: TrackInput[];
        try {
          tracks = sealedTracks(library.meetingPaths(row.id).audio);
        } catch {
          record(row.id, 'incompatibleOrCorrupt');
          continue;
        }
        if (tracks.length === 0) {
          record(row.id, 'skippedMissingAudio');
          continue;
        }
        const audioIdentity = await identityForTracks(tracks);
        if (audioIdentity === null) {
          record(row.id, 'skippedMissingAudio');
          continue;
        }
        let transcript: TranscriptFile;
        try {
          transcript = await library.readTranscript(row.id);
        } catch {
          record(row.id, 'incompatibleOrCorrupt');
          continue;
        }
        let existing: VoicesFile | null;
        try {
          existing = await library.readVoices(row.id);
        } catch {
          record(row.id, 'incompatibleOrCorrupt');
          continue;
        }
        if (existing && existing.speakers.length > 0) {
          await library.reconcileContributions(row.id);
          record(row.id, 'skippedExisting');
          continue;
        }
        if (
          meeting.voiceProfileRebuildSkip?.reason === 'noUsableSpans' &&
          meeting.voiceProfileRebuildSkip.transcriptRevision === transcript.revision &&
          meeting.voiceProfileRebuildSkip.audioIdentity === audioIdentity
        ) {
          record(row.id, 'noUsableSpans');
          continue;
        }

        if (modelStatus === undefined) {
          try {
            modelStatus =
              (await fingerprintWithSignal(fingerprint, modelPath, options.signal)) ===
              APPROVED_EMBEDDING_SHA256
                ? 'approved'
                : 'incompatible';
          } catch (error) {
            if (options.signal?.aborted) throw error;
            modelStatus = 'failed';
          }
        }
        if (modelStatus === 'incompatible') {
          record(row.id, 'incompatibleOrCorrupt');
          continue;
        }
        if (modelStatus === 'failed') {
          record(row.id, 'failed');
          continue;
        }

        const controller = new AbortController();
        const abort = () => controller.abort(options.signal?.reason);
        options.signal?.addEventListener('abort', abort, { once: true });
        try {
          await mkdir(workDir, { recursive: true });
          controller.signal.throwIfAborted();
          const run = () =>
            embed({ meetingId: row.id, transcript, tracks, workDir, signal: controller.signal });
          const speakers = await abortable(
            () => (options.modelGate ? options.modelGate.run(run, controller.signal) : run()),
            controller.signal,
          );
          controller.signal.throwIfAborted();
          const voices = finalVoicesFile({ speakers });
          const checkedFingerprint = await fingerprintWithSignal(
            fingerprint,
            modelPath,
            controller.signal,
          );
          if (checkedFingerprint !== APPROVED_EMBEDDING_SHA256) {
            record(row.id, 'incompatibleOrCorrupt');
            continue;
          }
          const currentAudioIdentity = async (): Promise<string | null> => {
            const currentTracks = sealedTracks(library.meetingPaths(row.id).audio);
            if (currentTracks.length === 0) return null;
            return identityForTracks(currentTracks);
          };
          const commit = await library.commitVoiceProfileRebuild(row.id, {
            transcriptRevision: transcript.revision,
            audioIdentity,
            readAudioIdentity: currentAudioIdentity,
            allowProfiles: options.enabled,
            outcome: voices ? 'rebuilt' : 'noUsableSpans',
            voices,
            signal: controller.signal,
          });
          if (commit === 'committed') record(row.id, voices ? 'rebuilt' : 'noUsableSpans');
          else if (commit === 'missingAudio') record(row.id, 'skippedMissingAudio');
          else if (commit === 'disabled') record(row.id, 'skippedDisabled');
          else record(row.id, 'failed');
        } finally {
          options.signal?.removeEventListener('abort', abort);
          await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
        }
      } catch (error) {
        if (options.signal?.aborted) throw error;
        record(row.id, 'failed');
      }
    }
  } finally {
    release();
  }
  return result;
}

interface RebuildConfig {
  tools?: Partial<ToolPaths>;
  models?: Partial<ModelPaths>;
}

export interface VoiceProfileEmbeddingServices {
  assemble?: typeof assembleChunks;
  embedSpans?: (
    wavPath: string,
    spans: { start: number; end: number }[],
    signal: AbortSignal,
  ) => Promise<(number[] | null)[]>;
}

function selectStoredEmbeddingSpans(transcript: TranscriptFile): {
  speakerIds: Map<string, number>;
  spans: ReturnType<typeof embeddingSpans>;
} {
  const speakerIds = new Map<string, number>();
  const raw = transcript.segments.flatMap((segment) => {
    if (segment.pass !== 'final' || segment.track !== 'meeting' || !segment.words.length) {
      return [];
    }
    let speaker = speakerIds.get(segment.speakerId);
    if (speaker === undefined) {
      speaker = speakerIds.size;
      speakerIds.set(segment.speakerId, speaker);
    }
    const spans: { start: number; end: number; speaker: number }[] = [];
    let startMs: number | undefined;
    let endMs = 0;
    const flush = () => {
      if (startMs !== undefined && endMs > startMs) {
        spans.push({ start: startMs / 1000, end: endMs / 1000, speaker });
      }
      startMs = undefined;
    };
    for (const word of segment.words) {
      if (startMs !== undefined && (word.startMs - endMs > 750 || word.endMs - startMs > 8000)) {
        flush();
      }
      startMs ??= word.startMs;
      endMs = word.endMs;
    }
    flush();
    return spans;
  });
  return { speakerIds, spans: embeddingSpans(raw) };
}

function aggregateSpeakerEmbeddings(
  transcript: TranscriptFile,
  speakerIds: Map<string, number>,
  spans: ReturnType<typeof embeddingSpans>,
  vectors: (number[] | null)[],
): FinalSpeaker[] {
  const totals = new Map<number, { vector: number[]; segments: number }>();
  spans.forEach((span, index) => {
    const vector = vectors[index];
    if (!vector?.length || !vector.every(Number.isFinite)) return;
    const weight = span.end - span.start;
    const total = totals.get(span.speaker) ?? {
      vector: vector.map(() => 0),
      segments: 0,
    };
    if (total.vector.length !== vector.length) return;
    vector.forEach((value, i) => (total.vector[i]! += value * weight));
    total.segments++;
    totals.set(span.speaker, total);
  });
  return transcript.speakers.map((speaker) => {
    const index = speakerIds.get(speaker.id);
    const total = index === undefined ? undefined : totals.get(index);
    const norm = total ? Math.hypot(...total.vector) : 0;
    return {
      id: speaker.id,
      label: speaker.label,
      speechMs: 0,
      ...(total && norm > 0 ? { embedding: total.vector.map((value) => value / norm) } : {}),
      embeddingSegments: total?.segments ?? 0,
    };
  });
}

/** Creates the embedding-only worker; it never starts Whisper or runs diarization. */
export function createStoredVoiceEmbeddingRunner(
  tools: ToolPaths,
  models: ModelPaths,
  services: VoiceProfileEmbeddingServices = {},
): VoiceProfileEmbeddingRunner {
  return async ({ transcript, tracks, workDir, signal }) => {
    const meetingTrack = tracks.find((track) => track.kind === 'meeting');
    if (!meetingTrack)
      return transcript.speakers.map((speaker) => ({
        id: speaker.id,
        label: speaker.label,
        speechMs: 0,
        embeddingSegments: 0,
      }));

    const wavPath = join(workDir, `voice-profile-${randomUUID()}.wav`);
    try {
      if (!('chunks' in meetingTrack.source)) {
        throw new Error('Stored voice-profile rebuilding requires sealed audio chunks.');
      }
      const assemble = services.assemble ?? assembleChunks;
      await assemble(tools, meetingTrack.source.chunks, wavPath, signal);
      const { speakerIds, spans } = selectStoredEmbeddingSpans(transcript);
      const selected = spans.map(({ start, end }) => ({ start, end }));
      const vectors = services.embedSpans
        ? await services.embedSpans(wavPath, selected, signal)
        : await withSherpa(tools, models, signal, (sherpa) => sherpa.embedSpans(wavPath, selected));
      return aggregateSpeakerEmbeddings(transcript, speakerIds, spans, vectors);
    } finally {
      await rm(wavPath, { force: true }).catch(() => undefined);
    }
  };
}

async function withSherpa<T>(
  tools: ToolPaths,
  models: ModelPaths,
  signal: AbortSignal,
  run: (sherpa: SherpaWorker) => Promise<T>,
): Promise<T> {
  const sherpa = await SherpaWorker.start(tools, models, 4, signal);
  try {
    const result = await run(sherpa);
    await sherpa.close();
    return result;
  } catch (error) {
    sherpa.kill();
    throw error;
  }
}

/** Reads the smaller tool/model set required for embedding only, without requiring ASR models. */
export async function loadVoiceEmbeddingSetup(configPath: string): Promise<{
  tools: ToolPaths;
  models: ModelPaths;
}> {
  const parsed = JSON.parse(await readFile(configPath, 'utf8')) as RebuildConfig | null;
  if (!parsed || typeof parsed !== 'object') throw new Error('Voice-profile config is invalid.');
  const tools = parsed.tools ?? {};
  const models = parsed.models ?? {};
  const required = [tools.ffmpeg, tools.sherpaSidecar, models.segmentation, models.embedding];
  if (required.some((path) => !path || !existsSync(path))) {
    throw new Error('Voice-profile embedding tools or models are missing.');
  }
  return { tools: toolsIn('', tools), models: models as ModelPaths };
}

/** Entry point for an explicit app action; setup does not run until the caller invokes it. */
export async function rebuildVoiceProfilesFromStoredAudio(
  library: Library,
  configPath: string,
  options: VoiceProfileRebuildOptions,
): Promise<VoiceProfileRebuildResult> {
  options.signal?.throwIfAborted();
  const { tools, models } = await loadVoiceEmbeddingSetup(configPath);
  const embed = createStoredVoiceEmbeddingRunner(tools, models);
  return rebuildMissingVoiceProfiles(library, models.embedding, embed, options);
}
