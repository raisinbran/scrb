import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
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
import type { Library, TranscriptFile } from '@scrb/storage';
import { sealedTracks } from './final-pass.ts';
import { APPROVED_EMBEDDING_SHA256, hashModel } from './profile-matching.ts';
import { saveFinalVoices } from './voices.ts';
import type { LargeModelGate } from './large-model-gate.ts';

export interface VoiceProfileRebuildResult {
  rebuilt: number;
  skippedExisting: number;
  skippedMissingAudio: number;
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
  fingerprint?: (path: string) => Promise<string>;
  modelGate?: LargeModelGate;
}

/** Builds missing meeting voice files only when called by an explicit app action. */
export async function rebuildMissingVoiceProfiles(
  library: Library,
  modelPath: string,
  embed: VoiceProfileEmbeddingRunner,
  options: VoiceProfileRebuildOptions = {},
): Promise<VoiceProfileRebuildResult> {
  const fingerprint = options.fingerprint ?? hashModel;
  if ((await fingerprint(modelPath)) !== APPROVED_EMBEDDING_SHA256) {
    throw new Error('The configured embedding model is not approved for voice profiles.');
  }

  const result: VoiceProfileRebuildResult = {
    rebuilt: 0,
    skippedExisting: 0,
    skippedMissingAudio: 0,
  };

  for (const row of library.listMeetings()) {
    if (row.status !== 'ready') continue;
    options.signal?.throwIfAborted();
    let meeting = await library.getMeeting(row.id);
    if (meeting.status !== 'ready') continue;

    const existing = await library.readVoices(row.id);
    if (existing) {
      await library.reconcileContributions(row.id);
      result.skippedExisting++;
      continue;
    }

    if (meeting.audioDeletedAt !== null) {
      result.skippedMissingAudio++;
      continue;
    }
    const tracks = sealedTracks(library.meetingPaths(row.id).audio);
    if (
      tracks.length === 0 ||
      tracks.some(
        (track) =>
          'chunks' in track.source && track.source.chunks.some((chunk) => !existsSync(chunk.path)),
      )
    ) {
      result.skippedMissingAudio++;
      continue;
    }

    const updated = await library.updateMeetingIf(
      row.id,
      (current) => current.status === 'ready' && current.audioDeletedAt === null,
      { buildVoiceProfiles: true },
    );
    if (!updated) continue;
    meeting = updated;
    if (await library.readVoices(row.id)) {
      await library.reconcileContributions(row.id);
      result.skippedExisting++;
      continue;
    }

    const transcript = await library.readTranscript(row.id);
    const controller = new AbortController();
    const abort = () => controller.abort(options.signal?.reason);
    options.signal?.addEventListener('abort', abort, { once: true });
    const workDir = join(library.meetingCache(row.id), `voice-profile-rebuild-${randomUUID()}`);
    try {
      await mkdir(workDir, { recursive: true });
      options.signal?.throwIfAborted();
      const run = () =>
        embed({ meetingId: row.id, transcript, tracks, workDir, signal: controller.signal });
      const speakers = options.modelGate
        ? await options.modelGate.run(run, controller.signal)
        : await run();
      controller.signal.throwIfAborted();
      const voicesTranscript = {
        version: 1 as const,
        durationMs: meeting.durationMs,
        words: [],
        turns: [],
        speakers,
        spans: [],
        models: { speech: '', segmentation: '', embedding: '' },
        timing: { transcribeMs: 0, diarizeMs: 0 },
      };
      await saveFinalVoices(library, row.id, voicesTranscript, modelPath, fingerprint);
      if (!(await library.readVoices(row.id))) {
        throw new Error(`Voice embeddings were not saved for meeting ${row.id}.`);
      }
      await library.reconcileContributions(row.id);
      result.rebuilt++;
    } finally {
      options.signal?.removeEventListener('abort', abort);
      await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
  return result;
}

interface RebuildConfig {
  tools?: Partial<ToolPaths>;
  models?: Partial<ModelPaths>;
}

/** Creates the embedding-only worker; it never starts Whisper or runs diarization. */
export function createStoredVoiceEmbeddingRunner(
  tools: ToolPaths,
  models: ModelPaths,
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
      await assembleChunks(tools, meetingTrack.source.chunks, wavPath, signal);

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
          if (
            startMs !== undefined &&
            (word.startMs - endMs > 750 || word.endMs - startMs > 8000)
          ) {
            flush();
          }
          startMs ??= word.startMs;
          endMs = word.endMs;
        }
        flush();
        return spans;
      });
      const spans = embeddingSpans(raw);
      const vectors = await withSherpa(tools, models, signal, (sherpa) =>
        sherpa.embedSpans(
          wavPath,
          spans.map(({ start, end }) => ({ start, end })),
        ),
      );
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
