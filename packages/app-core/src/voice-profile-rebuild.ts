import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  assembleChunks,
  embeddingSpans,
  isMicVoiceId,
  SherpaWorker,
  YOU_ID,
  toolsIn,
  type FinalSpeaker,
  type ModelPaths,
  type ToolPaths,
  type TrackInput,
} from '@scrb/transcription';
import { errorFields, StorageError, type Library, type TranscriptFile } from '@scrb/storage';
import { sealedTracks } from './final-pass.ts';
import {
  APPROVED_EMBEDDING_SHA256,
  APPROVED_PROFILE_MODEL,
  hashModel,
} from './profile-matching.ts';
import { finalVoiceEntries } from './voices.ts';
import { createSettingsHandlers } from './settings.ts';
import type { LargeModelGate } from './large-model-gate.ts';

export interface VoiceProfileRebuildResult {
  rebuilt: number;
  skippedExisting: number;
  skippedMissingAudio: number;
  noMeetingTrack: number;
  noUsableSpans: number;
  incompatible: number;
  /** Some eligible speakers have evidence and the rest failed extraction; they retry next run. */
  partial: number;
  failed: number;
  skippedChanged: number;
}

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
  signal?: AbortSignal;
  fingerprint?: (path: string, signal?: AbortSignal) => Promise<string>;
  modelGate?: LargeModelGate;
}

const activeRebuilds = new WeakSet<Library>();

async function audioSnapshot(audio: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const tracks = sealedTracks(audio);
  const files = tracks.flatMap((track) => [
    join(audio, track.kind === 'meeting' ? 'meeting' : 'microphone', 'chunks.json'),
    ...('chunks' in track.source ? track.source.chunks.map((chunk) => chunk.path) : []),
  ]);
  const identity = [];
  try {
    for (const file of files) {
      signal.throwIfAborted();
      const info = await stat(file, { bigint: true });
      if (!info.isFile()) return null;
      identity.push([file, info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].map(String));
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  signal.throwIfAborted();
  return { tracks, identity: JSON.stringify([tracks, identity]) };
}

function selectStoredSpans(transcript: TranscriptFile) {
  const speakerIds = new Map<string, number>();
  const raw = transcript.segments.flatMap((segment) => {
    if (
      segment.pass !== 'final' ||
      segment.track !== 'meeting' ||
      !segment.words.length ||
      segment.speakerId === YOU_ID ||
      isMicVoiceId(segment.speakerId) ||
      !transcript.speakers.some((speaker) => speaker.id === segment.speakerId)
    ) {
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
  const spans = embeddingSpans(raw);
  const withSpans = new Set(spans.map((span) => span.speaker));
  const eligible = [...speakerIds].filter(([, index]) => withSpans.has(index)).map(([id]) => id);
  return { speakerIds, spans, eligible };
}

function transcriptForSpeakers(
  transcript: TranscriptFile,
  speakerIds: ReadonlySet<string>,
): TranscriptFile {
  return {
    ...transcript,
    speakers: transcript.speakers.filter((speaker) => speakerIds.has(speaker.id)),
    segments: transcript.segments.filter((segment) => speakerIds.has(segment.speakerId)),
  };
}

/** Builds missing meeting voice files only when called by an explicit app action. */
export async function rebuildMissingVoiceProfiles(
  library: Library,
  modelPath: string,
  embed: VoiceProfileEmbeddingRunner,
  options: VoiceProfileRebuildOptions = {},
): Promise<VoiceProfileRebuildResult> {
  if (activeRebuilds.has(library)) throw new Error('A voice profile rebuild is already running.');
  activeRebuilds.add(library);
  const signal = options.signal ?? new AbortController().signal;
  const fingerprint = options.fingerprint ?? hashModel;
  const enabled = () =>
    createSettingsHandlers(library.settings, library.paths.root).getSettings().voiceProfiles;
  const result: VoiceProfileRebuildResult = {
    rebuilt: 0,
    skippedExisting: 0,
    skippedMissingAudio: 0,
    noMeetingTrack: 0,
    noUsableSpans: 0,
    incompatible: 0,
    partial: 0,
    failed: 0,
    skippedChanged: 0,
  };
  try {
    signal.throwIfAborted();
    if (!enabled()) return result;
    if ((await fingerprint(modelPath, signal)) !== APPROVED_EMBEDDING_SHA256) {
      throw new Error('The configured embedding model is not approved for voice profiles.');
    }
    signal.throwIfAborted();
    for (const row of library.listMeetings()) {
      signal.throwIfAborted();
      if (row.status !== 'ready') continue;
      if (!enabled()) break;
      let workDir: string | undefined;
      try {
        const meeting = await library.getMeeting(row.id);
        if (meeting.status !== 'ready') {
          result.skippedChanged++;
          continue;
        }
        if (meeting.audioDeletedAt !== null) {
          result.skippedMissingAudio++;
          continue;
        }
        const audio = library.meetingPaths(row.id).audio;
        const snapshot = await audioSnapshot(audio, signal);
        if (!snapshot || snapshot.tracks.length === 0) {
          result.skippedMissingAudio++;
          continue;
        }
        // Finish or undo any interrupted evidence update before reading the evidence.
        await library.recoverInterruptedVoices(row.id);
        const transcript = await library.readTranscript(row.id);
        const existing = await library.readVoices(row.id);
        if (existing && existing.modelId !== APPROVED_PROFILE_MODEL) {
          result.incompatible++;
          continue;
        }
        // A speaker with a valid vector is complete; an eligible speaker without one retries below.
        let kept: ReturnType<typeof finalVoiceEntries> = [];
        if (existing?.speakers.length) {
          const known = new Set(transcript.speakers.map((speaker) => speaker.id));
          if (
            existing.speakers.some(
              (voice) => !known.has(voice.speakerId) || !(Math.hypot(...voice.embedding) > 0),
            )
          ) {
            result.incompatible++;
            continue;
          }
          const have = new Set(existing.speakers.map((voice) => voice.speakerId));
          if (selectStoredSpans(transcript).eligible.every((id) => have.has(id))) {
            await library.reconcileContributions(row.id);
            result.skippedExisting++;
            continue;
          }
          kept = existing.speakers;
        }
        if (!snapshot.tracks.some((track) => track.kind === 'meeting')) {
          result.noMeetingTrack++;
          continue;
        }
        if (existing?.rebuildNoSpansRevision === transcript.revision) {
          result.skippedExisting++;
          continue;
        }
        const { eligible, spans: storedSpans } = selectStoredSpans(transcript);
        const missing = eligible.filter((id) => !kept.some((voice) => voice.speakerId === id));
        const noSpans = storedSpans.length === 0;
        let speakers: ReturnType<typeof finalVoiceEntries> = [];
        let partial = false;
        if (!noSpans) {
          workDir = join(library.meetingCache(row.id), `voice-profile-rebuild-${randomUUID()}`);
          await mkdir(workDir, { recursive: true });
          signal.throwIfAborted();
          const dir = workDir;
          const run = () =>
            embed({
              meetingId: row.id,
              transcript: transcriptForSpeakers(transcript, new Set(missing)),
              tracks: snapshot.tracks,
              workDir: dir,
              signal,
            });
          const computed = options.modelGate
            ? await options.modelGate.run(run, signal)
            : await run();
          signal.throwIfAborted();
          const known = new Set(transcript.speakers.map((speaker) => speaker.id));
          const have = new Set(kept.map((voice) => voice.speakerId));
          const fresh = finalVoiceEntries(computed).filter(
            (voice) => known.has(voice.speakerId) && !have.has(voice.speakerId),
          );
          speakers = [...kept, ...fresh];
          if (fresh.length === 0) {
            if (kept.length === 0) result.failed++;
            else result.partial++;
            continue;
          }
          const covered = new Set(speakers.map((voice) => voice.speakerId));
          partial = !eligible.every((id) => covered.has(id));
        }
        const committed = await library.commitRebuiltVoices(
          row.id,
          transcript.revision,
          meeting.buildVoiceProfiles,
          {
            modelId: APPROVED_PROFILE_MODEL,
            speakers,
            ...(noSpans ? { rebuildNoSpansRevision: transcript.revision } : {}),
          },
          async () =>
            enabled() &&
            (await audioSnapshot(audio, signal))?.identity === snapshot.identity &&
            enabled(),
          signal,
          kept.map((voice) => voice.speakerId),
        );
        if (!committed) result.skippedChanged++;
        else if (noSpans) result.noUsableSpans++;
        else if (partial) result.partial++;
        else result.rebuilt++;
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof StorageError && error.code === 'MEETING_NOT_FOUND') {
          result.skippedChanged++;
        } else if (
          error instanceof SyntaxError ||
          (error instanceof StorageError &&
            ['VOICES_CORRUPT', 'CORRUPT_FILE', 'UNSUPPORTED_VERSION'].includes(error.code))
        ) {
          result.incompatible++;
        } else {
          result.failed++;
          library.logger.log('warn', 'voice-rebuild-failed', {
            meetingId: row.id,
            ...errorFields(error),
          });
        }
      } finally {
        if (workDir) await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
      }
    }
    return result;
  } finally {
    activeRebuilds.delete(library);
  }
}

interface RebuildConfig {
  tools?: Partial<ToolPaths>;
  models?: Partial<ModelPaths>;
}

/** Creates the embedding-only worker; it never starts Whisper or runs diarization. */
export function createStoredVoiceEmbeddingRunner(
  tools: ToolPaths,
  models: ModelPaths,
  decode: typeof assembleChunks = assembleChunks,
  embedSpans: (
    wavPath: string,
    spans: { start: number; end: number }[],
    signal: AbortSignal,
  ) => Promise<(number[] | null)[]> = (wavPath, spans, signal) =>
    withSherpa(tools, models, signal, (sherpa) => sherpa.embedSpans(wavPath, spans)),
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
      await decode(tools, meetingTrack.source.chunks, wavPath, signal);

      const { speakerIds, spans } = selectStoredSpans(transcript);
      if (spans.length === 0) return [];
      const vectors = await embedSpans(
        wavPath,
        spans.map(({ start, end }) => ({ start, end })),
        signal,
      );
      const totals = new Map<number, { vector: number[]; segments: number }>();
      spans.forEach((span, index) => {
        const vector = vectors[index];
        if (!vector?.length || !vector.every(Number.isFinite) || !(Math.hypot(...vector) > 0)) {
          return;
        }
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
  options: VoiceProfileRebuildOptions = {},
): Promise<VoiceProfileRebuildResult> {
  const { tools, models } = await loadVoiceEmbeddingSetup(configPath);
  const embed = createStoredVoiceEmbeddingRunner(tools, models);
  return rebuildMissingVoiceProfiles(library, models.embedding, embed, options);
}
