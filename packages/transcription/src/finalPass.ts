import { mkdir, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { assembleChunks } from './audio.js';
import { filterMicCopy, type NoiseFilterSettings } from './noiseFilter.js';
import { removedEchoWords } from './echoRemoved.js';
import { transcribeInPieces } from './finalPieces.js';
import {
  echoLikeness,
  estimateLagMs,
  lagRange,
  readWavEnvelope,
  similarWord,
  type EchoLikeness,
} from './echoEnvelope.js';
import type { ModelPaths, ToolPaths } from './config.js';
import {
  decideMicSpeakers,
  MIC_SEPARATION,
  micShortTurns,
  type MicDecision,
  type MicDiagnostics,
} from './micSeparation.js';
import { contentMark, fileMark, PassProgress } from './passProgress.js';
import { SherpaWorker, type RawSegment } from './sherpa.js';
import {
  assignSpeakers,
  dot,
  embeddingSpans,
  RELABEL_DEFAULTS,
  relabelClusters,
  unit,
  type RawCluster,
  type RelabelOptions,
  type Span,
} from './speakers.js';
import type {
  FinalPhase,
  FinalSpeaker,
  FinalTranscript,
  Progress,
  SpeakerSpan,
  TrackInput,
  TrackKind,
  Turn,
  Word,
} from './types.js';
import type { WhisperWord } from './whisper.js';

/** Conservative default retained from the full-meeting AMI evaluations below. */
export const OVERSPLIT_THRESHOLD = 1.0;
const TURN_GAP_MS = 1500;
/** A turn longer than this is cut into paragraphs. */
export const MAX_PARAGRAPH_MS = 60_000;
/** Each piece around a cut needs at least this much time or this many words. */
const MIN_PIECE_MS = 2000;
const MIN_PIECE_WORDS = 3;
/** Another-track turn longer than this is a parallel turn, not an interjection. */
const MAX_INTERJECTION_MS = 10_000;
/** How far after an interjection's start a cut may move to a better boundary. */
const CUT_WINDOW_MS = 3000;
/** A pause this long between two words counts as a boundary. */
const CUT_PAUSE_MS = 400;
/** The length cap looks for a boundary this far before the cap. */
const CAP_WINDOW_MS = 15_000;
/** Option A (owner decision 2026-11-14): one-word backchannels cut. Option B: 2 words or 1000 ms. */
const MIN_INTERJECTION_WORDS = 1;
const MIN_INTERJECTION_MS = 0;
/** A mic word counts as room echo when the meeting track has the same word this close in time. */
export const ECHO_WINDOW_MS = 1000;
/** Echo needs this many matched mic words in a row, so a lone "yeah" from the user survives. */
const ECHO_MIN_RUN = 2;
export const YOU_ID = 'you';

export interface FinalPassOptions {
  tools: ToolPaths;
  models: ModelPaths;
  tracks: TrackInput[];
  /** Scratch space; removed when the pass ends. */
  workDir: string;
  /**
   * Keeps the results of finished stages here, outside `workDir`, so a pass that is stopped and run
   * again repeats only the stage it was in. The caller removes it once the pass is over.
   */
  progressDir?: string;
  /** Test seam for removing scratch files; defaults to fs.rm. */
  removeScratch?: (path: string) => Promise<void>;
  /** Called with only the error code (never a path) when the scratch directory could not be removed. */
  onScratchLeft?: (code: string) => void;
  threads?: number;
  /** Threads for the speaker tool (sherpa); defaults to `threads`. */
  sherpaThreads?: number;
  useGpu?: boolean;
  language?: string;
  vocabularyHint?: string;
  relabel?: RelabelOptions;
  /** Explicit override for bounded threshold evaluation; normal app calls keep the default. */
  finalDiarizationThreshold?: number;
  /** Overrides the `MIC_SEPARATION` kill switch (tests and evaluation only). */
  micSeparation?: boolean;
  /** The transcript holds user edits on mic voices: keep them, skip separation. */
  micEdited?: boolean;
  /** Mic-stage diagnostics: counts and similarities only. */
  onMicDiagnostics?: (fields: MicDiagnostics) => void;
  /** Called once per pass with counts and similarities only: no audio, text or names. */
  onDiagnostics?: (fields: FinalPassDiagnostics) => void;
  /**
   * Off unless set. Recognition then runs on a disposable filtered copy of the mic track; the saved
   * tracks are never changed, and any problem falls back to the unfiltered mic copy.
   */
  noiseFilter?: {
    helperPath: string | undefined;
    settings: NoiseFilterSettings;
    /** Outcome only: no audio, text or paths. */
    onResult?: (r: { filtered: boolean; bypassReason?: string }) => void;
  };
  /**
   * Off unless set.  The echo canceller runs on a scratch copy of the mic and is only measured:
   * mic words whose loudness it removes count as echo.  Recognition and the saved tracks are
   * untouched, and any problem leaves today's result.
   */
  echoRemoval?: {
    helperPath: string | undefined;
    /** Outcome only: no audio, text or paths. */
    onResult?: (r: { applied: boolean; bypassReason?: string }) => void;
  };
  signal?: AbortSignal;
  onProgress?: (p: Progress<FinalPhase>) => void;
}

interface TrackResult {
  kind: TrackKind;
  wavPath: string;
  words: WhisperWord[];
}

/**
 * Words, timing and speakers for a whole meeting.  Stages run one after the
 * other in child processes, each exiting before the next starts, so only one
 * large model is ever loaded.
 */
export async function runFinalPass(o: FinalPassOptions): Promise<FinalTranscript> {
  await mkdir(o.workDir, { recursive: true });
  try {
    const threads = o.threads ?? 4;
    const report = (phase: FinalPhase, fraction: number): void =>
      o.onProgress?.({ phase, fraction });

    const prepared: { kind: TrackKind; wavPath: string }[] = [];
    for (const [i, track] of o.tracks.entries()) {
      if ('wavPath' in track.source) {
        prepared.push({ kind: track.kind, wavPath: track.source.wavPath });
        continue;
      }
      const wavPath = join(o.workDir, `track-${i}.wav`);
      report('assembling', i / o.tracks.length);
      await assembleChunks(o.tools, track.source.chunks, wavPath, o.signal);
      prepared.push({ kind: track.kind, wavPath });
    }

    const meetingWav = prepared.find((t) => t.kind === 'meeting')?.wavPath;
    const progress = new PassProgress(o.progressDir);
    /** The file recognition reads: a filtered copy of the mic when that is on and works. */
    const recognitionPath = async (track: { kind: TrackKind; wavPath: string }) => {
      if (!o.noiseFilter || track.kind !== 'mic') return track.wavPath;
      const r = await filterMicCopy({
        helperPath: o.noiseFilter.helperPath,
        micWav: track.wavPath,
        meetingWav,
        workDir: o.workDir,
        settings: o.noiseFilter.settings,
        ...(o.removeScratch ? { remove: o.removeScratch } : {}),
        ...(o.signal ? { signal: o.signal } : {}),
      });
      o.noiseFilter.onResult?.(
        r.kind === 'filtered' ? { filtered: true } : { filtered: false, bypassReason: r.reason },
      );
      return r.kind === 'filtered' ? r.wavPath : track.wavPath;
    };

    const transcribeStart = Date.now();
    const results: TrackResult[] = [];
    for (const [i, track] of prepared.entries()) {
      let marked: Promise<object> | undefined;
      // Read once per track: hashing hours of audio again for every piece would be slow.
      const inputs = () =>
        (marked ??= (async () => ({
          kind: track.kind,
          // The mic filter also hears the meeting track, so its words depend on every track.
          audio: await audioMarks(
            o.noiseFilter && track.kind === 'mic' ? o.tracks : [o.tracks[i]!],
          ),
          models: await Promise.all([o.models.speechFinal, o.models.vad].map(fileMark)),
          tool: await fileMark(o.tools.whisperCli),
          // Someone may switch the graphics card off because its words were bad.
          useGpu: o.useGpu ?? null,
          language: o.language ?? null,
          prompt: o.vocabularyHint ?? null,
          filter:
            track.kind === 'mic' && o.noiseFilter
              ? {
                  settings: o.noiseFilter.settings,
                  tool: o.noiseFilter.helperPath ? await fileMark(o.noiseFilter.helperPath) : null,
                }
              : null,
        }))());
      const words = await progress.stage(`words-${i}`, inputs, isWords, async () =>
        transcribeInPieces(o.tools, await recognitionPath(track), o.workDir, {
          model: o.models.speechFinal,
          vadModel: o.models.vad,
          threads,
          ...(o.useGpu === undefined ? {} : { useGpu: o.useGpu }),
          ...(o.language ? { language: o.language } : {}),
          ...(o.vocabularyHint ? { prompt: o.vocabularyHint } : {}),
          ...(o.signal ? { signal: o.signal } : {}),
          onFraction: (f) => report('transcribing', (i + f) / prepared.length),
          keep: (index, range, decode) =>
            progress.stage(
              `words-${i}-piece-${index}`,
              async () => [await inputs(), range],
              isWords,
              decode,
            ),
        }),
      );
      // A saved track reports nothing while it is read back, so the bar moves past it here.
      report('transcribing', (i + 1) / prepared.length);
      results.push({ kind: track.kind, wavPath: track.wavPath, words });
    }
    const transcribeMs = Date.now() - transcribeStart;

    const diarizeStart = Date.now();
    const meeting = results.find((r) => r.kind === 'meeting');
    const micTrack = results.find((r) => r.kind === 'mic');
    const micSeparates =
      (o.micSeparation ?? MIC_SEPARATION) &&
      !!micTrack &&
      micTrack.words.length > 0 &&
      !o.micEdited;
    // Speaker work runs once per track; each gets an equal share of the diarizing phase.
    const speakerParts = (meeting ? 1 : 0) + (micSeparates ? 1 : 0);
    const speakerReport = (part: number) => (f: number) =>
      report('diarizing', (part + Math.min(1, Math.max(0, f))) / Math.max(1, speakerParts));
    const speakers = meeting
      ? await meetingSpeakers(
          o,
          progress,
          meeting.wavPath,
          o.sherpaThreads ?? threads,
          speakerReport(0),
        )
      : { spans: [], speakers: [] };
    if (meeting && 'diagnostics' in speakers) {
      o.onDiagnostics?.({
        ...speakers.diagnostics,
        speechModel: basename(o.models.speechFinal),
        segmentationModel: basename(o.models.segmentation),
        embeddingModel: basename(o.models.embedding),
      });
    }
    const diarizeMs = Date.now() - diarizeStart;

    let diarizeMsMic = 0;
    let echoAudio =
      micTrack && meeting ? await readEchoAudio(micTrack.wavPath, meeting.wavPath) : undefined;
    if (o.echoRemoval) {
      if (echoAudio && micTrack && meeting) {
        echoAudio = await withCancelledMic(o, echoAudio, micTrack.wavPath, meeting.wavPath);
      } else {
        o.echoRemoval.onResult?.({
          applied: false,
          bypassReason: micTrack && meeting ? 'invalid-input' : 'no-reference',
        });
      }
    }
    let mic: MicLabels | undefined;
    if ((o.micSeparation ?? MIC_SEPARATION) && micTrack && micTrack.words.length > 0) {
      if (o.micEdited) console.warn('mic separation skipped: mic voices carry user edits');
      else {
        const micStart = Date.now();
        mic = await separateMic(
          o,
          micTrack,
          meeting?.words ?? [],
          speakers,
          echoAudio,
          o.sherpaThreads ?? threads,
          speakerReport(meeting ? 1 : 0),
        );
        diarizeMsMic = Date.now() - micStart;
      }
    }
    const transcript = assemble(results, speakers.spans, speakers.speakers, echoAudio, mic);
    report('done', 1);
    return {
      ...transcript,
      models: {
        speech: basename(o.models.speechFinal),
        segmentation: basename(o.models.segmentation),
        embedding: basename(o.models.embedding),
      },
      timing: { transcribeMs, diarizeMs: diarizeMs + diarizeMsMic },
    };
  } finally {
    // A locked or denied scratch removal (Windows) must not replace a finished transcript or
    // the error that ended the pass; the leftover scratch is cleaned up with the next pass.
    try {
      await (o.removeScratch ?? ((p: string) => rm(p, { recursive: true, force: true })))(
        o.workDir,
      );
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      o.onScratchLeft?.(typeof code === 'string' ? code : 'unknown');
    }
  }
}

/** Share of one track's speaker work spent in diarization proper; the rest is voice embedding. */
const DIARIZE_SHARE = 0.8;

type MicLabels = Pick<MicDecision, 'ids' | 'speakers'>;

/**
 * Optional stage: an error or timeout returns undefined (today's all-You result); a caller
 * abort propagates like every other stage.
 */
async function separateMic(
  o: FinalPassOptions,
  mic: TrackResult,
  meetingWords: { text: string; startMs: number }[],
  meeting: { spans: SpeakerSpan[]; speakers: FinalSpeaker[] },
  echoAudio: EchoAudio | undefined,
  threads: number,
  onFraction: (fraction: number) => void,
): Promise<MicLabels | undefined> {
  const kept = dropRoomEcho(mic.words, meetingWords, echoAudio);
  if (kept.length === 0) return undefined;
  const lastMs = kept.reduce((m, w) => Math.max(m, w.endMs), 0);
  const budgetMs = Math.max(120_000, lastMs / 2);
  const inner = new AbortController();
  const timer = setTimeout(() => inner.abort(), budgetMs);
  const signal = o.signal ? AbortSignal.any([o.signal, inner.signal]) : inner.signal;
  try {
    const sherpa = await SherpaWorker.start(o.tools, o.models, threads, signal);
    try {
      const raw = await sherpa.diarizeFile(
        mic.wavPath,
        resolveFinalSpeakerThreshold(o.finalDiarizationThreshold),
        (f) => onFraction(f * DIARIZE_SHARE),
      );
      const toEmbed = embeddingSpans(raw);
      const vectors = await sherpa.embedSpans(mic.wavPath, toEmbed, (f) =>
        onFraction(DIARIZE_SHARE + f * 0.1),
      );
      const turns = micShortTurns(kept);
      const turnVectors = await sherpa.embedSpans(mic.wavPath, turns, (f) =>
        onFraction(DIARIZE_SHARE + 0.1 + f * (1 - DIARIZE_SHARE - 0.1)),
      );
      await sherpa.close();
      const decision = decideMicSpeakers({
        raw,
        embedded: toEmbed.flatMap((s, i) =>
          vectors[i] ? [{ segment: s, vector: vectors[i] }] : [],
        ),
        words: kept,
        shortTurnVectors: turnVectors,
        meeting,
        meetingSpeakerCount: meeting.speakers.length,
      });
      if (decision) o.onMicDiagnostics?.(decision.diagnostics);
      return decision ? { ids: decision.ids, speakers: decision.speakers } : undefined;
    } catch (err) {
      sherpa.kill();
      throw err;
    }
  } catch (err) {
    if (o.signal?.aborted) throw err;
    console.warn(`mic separation failed, keeping all You: ${(err as Error).message}`);
    return undefined;
  } finally {
    clearTimeout(timer);
  }
}

async function audioMarks(tracks: TrackInput[]): Promise<unknown> {
  const marks: unknown[] = [];
  for (const { kind, source } of tracks) {
    if ('wavPath' in source) marks.push([kind, await contentMark(source.wavPath)]);
    else {
      for (const { path, startMs, durationMs } of source.chunks)
        marks.push([kind, await contentMark(path), startMs, durationMs]);
    }
  }
  return marks;
}

const isWords = (value: unknown): value is WhisperWord[] => Array.isArray(value);

const isSegments = (value: unknown): value is RawSegment[] => Array.isArray(value);
const isVectors = (value: unknown): value is (number[] | null)[] => Array.isArray(value);

/**
 * Finds who speaks when, then takes a voice print of each stretch worth one. Each result is saved
 * as it finishes; the first takes most of the time (docs/plans/speaker-labelling-saved-partway-20261226.md).
 */
async function meetingSpeakers(
  o: FinalPassOptions,
  progress: PassProgress,
  wavPath: string,
  threads: number,
  onFraction: (fraction: number) => void,
): Promise<DecidedSpeakers> {
  const threshold = resolveFinalSpeakerThreshold(o.finalDiarizationThreshold);
  let marked: Promise<object> | undefined;
  const inputs = () =>
    (marked ??= (async () => ({
      audio: await audioMarks(o.tracks.filter((t) => t.kind === 'meeting')),
      models: await Promise.all([o.models.segmentation, o.models.embedding].map(fileMark)),
      tool: await fileMark(o.tools.sherpaSidecar),
      threshold,
    }))());
  let started: SherpaWorker | undefined;
  // Both steps share one worker, which loads its models only if a result is not saved yet.
  const sherpa = async () =>
    (started ??= await SherpaWorker.start(o.tools, o.models, threads, o.signal));
  try {
    const raw = await progress.stage('meeting-segments', inputs, isSegments, async () =>
      (await sherpa()).diarizeFile(wavPath, threshold, (f) => onFraction(f * DIARIZE_SHARE)),
    );
    // A saved result reports nothing while it is read back, so the bar moves past it here.
    onFraction(DIARIZE_SHARE);
    const spans = embeddingSpans(raw);
    const vectors = await progress.stage(
      'meeting-voices',
      async () => [await inputs(), spans],
      isVectors,
      async () =>
        (await sherpa()).embedSpans(wavPath, spans, (f) =>
          onFraction(DIARIZE_SHARE + f * (1 - DIARIZE_SHARE)),
        ),
    );
    await started?.close();
    onFraction(1);
    const embedded = spans.flatMap((s, i) =>
      vectors[i] ? [{ segment: s, vector: vectors[i] }] : [],
    );
    return decideSpeakers(raw, embedded, o.relabel);
  } catch (err) {
    started?.kill();
    throw err;
  }
}

export interface EmbeddedSegment {
  segment: RawSegment;
  vector: number[];
}

export function resolveFinalSpeakerThreshold(override: number | undefined): number {
  if (override === undefined) return OVERSPLIT_THRESHOLD;
  if (!Number.isFinite(override) || override <= 0 || override >= 2) {
    throw new Error('final diarization threshold must be a finite number between 0 and 2');
  }
  return override;
}

export interface DecidedSpeakers {
  spans: SpeakerSpan[];
  speakers: FinalSpeaker[];
  diagnostics: SpeakerDiagnostics;
}

/** Flat scalars, so the app log can store them as they are. */
export interface SpeakerDiagnostics {
  clustersBefore: number;
  clustersAfter: number;
  /** Speech seconds per cluster, rounded, biggest first, joined by ":" and cut at 64 characters. */
  clusterSecondsBefore: string;
  clusterSecondsAfter: string;
  /** Closest pair among the raw clusters; -1 when fewer than two have a voice. */
  closestRawSimilarity: number;
  /** Closest pair among the final speakers: how near two kept speakers came to merging. */
  closestFinalSimilarity: number;
  mergeLine: number;
  minSpeakerSeconds: number;
  /** -1 when short speakers are never kept. */
  shortSpeakerSeconds: number;
  shortMergeLine: number;
}

export type FinalPassDiagnostics = SpeakerDiagnostics & {
  speechModel: string;
  segmentationModel: string;
  embeddingModel: string;
};

function joinSeconds(ms: number[]): string {
  let out = '';
  for (const v of [...ms].sort((a, b) => b - a)) {
    const next = `${out ? `${out}:` : ''}${Math.round(v / 1000)}`;
    if (next.length > 64) break;
    out = next;
  }
  return out;
}

function closestSimilarity(vectors: readonly (readonly number[])[]): number {
  let best = -1;
  for (let i = 0; i < vectors.length; i++) {
    for (let j = i + 1; j < vectors.length; j++) {
      best = Math.max(best, dot(vectors[i]!, vectors[j]!));
    }
  }
  return Math.round(best * 100) / 100;
}

/** Pure final relabel: raw diarization plus embeddings to named-by-number speakers. */
export function decideSpeakers(
  raw: RawSegment[],
  embedded: EmbeddedSegment[],
  relabel: RelabelOptions = {},
): DecidedSpeakers {
  const clusters = new Map<number, RawCluster & { sum: number[] | null }>();
  for (const s of raw) {
    const c = clusters.get(s.speaker);
    const ms = (s.end - s.start) * 1000;
    if (c) c.speechMs += ms;
    else {
      clusters.set(s.speaker, {
        raw: s.speaker,
        speechMs: ms,
        embedding: null,
        embeddedSegments: 0,
        sum: null,
      });
    }
  }
  for (const { segment, vector } of embedded) {
    const c = clusters.get(segment.speaker);
    if (!c) continue;
    const weight = segment.end - segment.start;
    c.sum ??= vector.map(() => 0);
    for (let i = 0; i < vector.length; i++) c.sum[i]! += vector[i]! * weight;
    c.embeddedSegments++;
  }
  for (const c of clusters.values()) if (c.sum) c.embedding = unit(c.sum);

  const map = relabelClusters([...clusters.values()], relabel);
  const id = (index: number): string => `speaker-${index + 1}`;
  const spans: SpeakerSpan[] = raw
    .map((s) => ({
      startMs: Math.round(s.start * 1000),
      endMs: Math.round(s.end * 1000),
      speakerId: id(map.get(s.speaker) ?? 0),
    }))
    .sort((a, b) => a.startMs - b.startMs);

  const totals = new Map<number, { speechMs: number; sum: number[] | null; segments: number }>();
  for (const c of clusters.values()) {
    const index = map.get(c.raw) ?? 0;
    const t = totals.get(index) ?? { speechMs: 0, sum: null, segments: 0 };
    t.speechMs += c.speechMs;
    if (c.sum) {
      const sum = c.sum;
      t.sum = t.sum ? t.sum.map((x, i) => x + sum[i]!) : [...sum];
      t.segments += c.embeddedSegments;
    }
    totals.set(index, t);
  }
  const speakers: FinalSpeaker[] = [...totals.entries()]
    .sort(([a], [b]) => a - b)
    .map(([index, t]) => ({
      id: id(index),
      label: `Speaker ${index + 1}`,
      speechMs: Math.round(t.speechMs),
      ...(t.sum ? { embedding: unit(t.sum) } : {}),
      embeddingSegments: t.segments,
    }));
  const diagnostics: SpeakerDiagnostics = {
    clustersBefore: clusters.size,
    clustersAfter: speakers.length,
    clusterSecondsBefore: joinSeconds([...clusters.values()].map((c) => c.speechMs)),
    clusterSecondsAfter: joinSeconds(speakers.map((s) => s.speechMs)),
    closestRawSimilarity: closestSimilarity(
      [...clusters.values()].flatMap((c) => (c.embedding ? [c.embedding] : [])),
    ),
    closestFinalSimilarity: closestSimilarity(
      speakers.flatMap((s) => (s.embedding ? [s.embedding] : [])),
    ),
    mergeLine: relabel.mergeLine ?? RELABEL_DEFAULTS.mergeLine,
    minSpeakerSeconds: (relabel.minSpeakerMs ?? RELABEL_DEFAULTS.minSpeakerMs) / 1000,
    shortSpeakerSeconds: Number.isFinite(relabel.shortSpeakerMs ?? RELABEL_DEFAULTS.shortSpeakerMs)
      ? (relabel.shortSpeakerMs ?? RELABEL_DEFAULTS.shortSpeakerMs) / 1000
      : -1,
    shortMergeLine: relabel.shortMergeLine ?? RELABEL_DEFAULTS.shortMergeLine,
  };
  return { spans, speakers, diagnostics };
}

export function assemble(
  tracks: TrackResult[],
  spans: Span[],
  speakers: FinalSpeaker[],
  echoAudio?: EchoAudio,
  mic?: MicLabels,
): Pick<FinalTranscript, 'version' | 'durationMs' | 'words' | 'turns' | 'speakers' | 'spans'> {
  const words: Word[] = [];
  const all = [...speakers];
  const meetingWords = tracks.filter((t) => t.kind === 'meeting').flatMap((t) => t.words);
  for (const t of tracks) {
    if (t.kind === 'mic') {
      t.words = dropRoomEcho(t.words, meetingWords, echoAudio);
      const labels = mic && mic.ids.length === t.words.length ? mic : undefined;
      t.words.forEach((w, i) =>
        words.push({ ...w, track: 'mic', speakerId: labels?.ids[i] ?? YOU_ID }),
      );
      if (t.words.length > 0) {
        all.unshift({
          id: YOU_ID,
          label: 'You',
          speechMs: labels
            ? speechOf(t.words.filter((_, i) => labels.ids[i] === YOU_ID))
            : speechOf(t.words),
          embeddingSegments: 0,
        });
        if (labels) all.push(...labels.speakers);
      }
    } else {
      const ids = assignSpeakers(t.words, spans, 'speaker-1');
      t.words.forEach((w, i) => words.push({ ...w, track: 'meeting', speakerId: ids[i]! }));
    }
  }
  // Words stay grouped by track, each in time order, because a turn is a range of words.
  // One merged timeline made a mic that hears the room alternate with the meeting track,
  // one word per turn.  Turns are ordered by time instead.
  words.sort((a, b) => trackRank(a) - trackRank(b) || a.startMs - b.startMs || a.endMs - b.endMs);
  const lastSpan = spans.reduce((end, s) => Math.max(end, s.endMs), 0);
  return {
    version: 1,
    durationMs: words.reduce((end, w) => Math.max(end, w.endMs), lastSpan),
    words,
    turns: cutTurns(words, buildTurns(words)),
    speakers: all,
    spans: spans.map(({ startMs, endMs, speakerId }) => ({ startMs, endMs, speakerId })),
  };
}

/**
 * Adds the loudness of the canceller's scratch copy of the mic to `audio`.  Any problem keeps
 * `audio` as it was; a caller abort or a changed original still throws.
 */
async function withCancelledMic(
  o: FinalPassOptions,
  audio: EchoAudio,
  micWav: string,
  meetingWav: string,
): Promise<EchoAudio> {
  const report = o.echoRemoval?.onResult;
  const r = await filterMicCopy({
    helperPath: o.echoRemoval?.helperPath,
    micWav,
    meetingWav,
    workDir: o.workDir,
    settings: { noiseSuppression: 'off', echoCancellation: true, autoGain: false },
    ...(o.signal ? { signal: o.signal } : {}),
  });
  if (r.kind !== 'filtered') {
    report?.({ applied: false, bypassReason: r.reason });
    return audio;
  }
  const cleaned = await readWavEnvelope(r.wavPath).catch(() => null);
  if (!cleaned || cleaned.length !== audio.mic.length) {
    report?.({ applied: false, bypassReason: 'invalid-output' });
    return audio;
  }
  report?.({ applied: true });
  return { ...audio, cleaned };
}

/** Loudness of both saved tracks; undefined when either is not a plain final-pass WAV. */
async function readEchoAudio(micPath: string, meetingPath: string): Promise<EchoAudio | undefined> {
  const [mic, meeting] = await Promise.all([
    readWavEnvelope(micPath),
    readWavEnvelope(meetingPath),
  ]);
  return mic && meeting ? { mic, meeting } : undefined;
}

const trackRank = (w: Word): number => (w.track === 'meeting' ? 0 : 1);

export const bare = (text: string): string => text.toLowerCase().replace(/[^a-z0-9']/g, '');

/** Loudness patterns (see echoEnvelope.ts) of the two saved tracks. */
export interface EchoAudio {
  mic: Float32Array;
  meeting: Float32Array;
  /** Loudness of the mic after the echo canceller (scratch copy), same frames as `mic`. */
  cleaned?: Float32Array;
}

/** A word whose own loudness follows the meeting's this closely is echo even if the text differs. */
const ENV_CORR = 0.8;
const ENV_SPREAD_DB = 5;
/** Echo has the room's gain; a word this much louder or quieter than that is not the same sound. */
const ENV_GAIN_DB = 6;
/** Looser bar for a word whose text already nearly matched. */
const FUZZY_CORR = 0.6;
/** Loudness-only echo words need this many in a row when no text-matched echo sits beside them. */
const ENV_ALONE_RUN = 3;

type EchoWord = { text: string; startMs: number; endMs?: number };

/**
 * Removes mic words that re-capture the meeting audio from the speakers.
 *
 * Text rule: runs of at least ECHO_MIN_RUN mic words, each at most TURN_GAP_MS after the
 * previous, that match distinct meeting words, within ECHO_WINDOW_MS, in the same order.
 * A match is exact, or a near spelling (a word heard slightly differently); a run of only
 * near spellings counts when `audio` shows their loudness following the meeting's.
 *
 * Loudness rule (needs `audio`): once the recording shows echo at a steady delay, a mic word
 * whose loudness pattern follows the meeting's at that delay is echo, if it sits in a chain
 * with text-matched echo or in a chain of ENV_ALONE_RUN such words.  The user's own words
 * over the meeting usually do not follow its pattern and are kept, but some are lost when
 * they are no louder than the echo.  Not an echo canceller.
 */
export function dropRoomEcho<W extends EchoWord>(
  mic: W[],
  meeting: { text: string; startMs: number }[],
  audio?: EchoAudio,
): W[] {
  const kept = dropTextAndLoudnessEcho(mic, meeting, audio);
  if (!audio?.cleaned) return kept;
  const keptSet = new Set(kept);
  const own = [...mic].sort((a, b) => a.startMs - b.startMs);
  const textEcho = new Set(own.filter((w) => !keptSet.has(w)));
  const removed = removedEchoWords(own, textEcho, audio.mic, audio.cleaned);
  return kept.filter((w) => !removed.has(w));
}

function dropTextAndLoudnessEcho<W extends EchoWord>(
  mic: W[],
  meeting: { text: string; startMs: number }[],
  audio?: EchoAudio,
): W[] {
  const heard = [...meeting].sort((a, b) => a.startMs - b.startMs);
  const own = [...mic].sort((a, b) => a.startMs - b.startMs);
  const heardText = heard.map((m) => bare(m.text));
  // First meeting word that starts inside the window; only the window is scanned after it.
  const firstInWindow = (from: number): number => {
    let lo = 0;
    let hi = heard.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (heard[mid]!.startMs < from) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const heardAfter = (w: W, after: number): { k: number; near: boolean } | null => {
    const text = bare(w.text);
    const k0 = Math.max(after + 1, firstInWindow(w.startMs - ECHO_WINDOW_MS));
    let near = -1;
    for (let k = k0; k < heard.length && heard[k]!.startMs <= w.startMs + ECHO_WINDOW_MS; k++) {
      if (heardText[k] === text) return { k, near: false };
      if (near < 0 && similarWord(heardText[k]!, text)) near = k;
    }
    return near < 0 ? null : { k: near, near: true };
  };
  const endOf = (w: W): number => w.endMs ?? w.startMs + 300;
  const likeness = (w: W, range?: [number, number]): EchoLikeness | null =>
    audio ? echoLikeness(audio.mic, audio.meeting, w.startMs, endOf(w), ...(range ?? [])) : null;

  type Run = { word: W; near: boolean }[];
  const runs: Run[] = [];
  let run: Run = [];
  let last = -1;
  const endRun = (): void => {
    if (run.length >= ECHO_MIN_RUN) runs.push(run);
    run = [];
    last = -1;
  };
  for (const w of own) {
    if (run.length > 0 && w.startMs - run.at(-1)!.word.startMs > TURN_GAP_MS) endRun();
    if (!bare(w.text)) {
      endRun();
      continue;
    }
    let hit = heardAfter(w, last);
    if (!hit && run.length > 0) {
      endRun();
      hit = heardAfter(w, -1);
    }
    if (!hit) continue;
    run.push({ word: w, near: hit.near });
    last = hit.k;
  }
  endRun();

  const echo = new Set<W>();
  const certain: W[] = [];
  const nearOnly: Run[] = [];
  for (const r of runs) {
    if (r.some((x) => !x.near)) {
      for (const x of r) echo.add(x.word);
      for (const x of r) if (!x.near) certain.push(x.word);
    } else nearOnly.push(r);
  }
  if (!audio) return own.filter((w) => !echo.has(w));

  const room = estimateLagMs(
    audio.mic,
    audio.meeting,
    certain.map((w) => ({ startMs: w.startMs, endMs: endOf(w) })),
  );
  if (room === null) return own.filter((w) => !echo.has(w));
  const range = lagRange(room.lagMs);
  const follows = (w: W, corr: number): boolean => {
    const l = likeness(w, range);
    return (
      l !== null &&
      l.corr >= corr &&
      l.spreadDb <= ENV_SPREAD_DB &&
      Math.abs(l.offsetDb - room.offsetDb) <= ENV_GAIN_DB
    );
  };
  for (const r of nearOnly) {
    if (r.every((x) => follows(x.word, FUZZY_CORR))) for (const x of r) echo.add(x.word);
  }
  // Chains of consecutive mic words that are text echo or follow the meeting's loudness.
  let chain: { word: W; text: boolean }[] = [];
  const endChain = (): void => {
    const text = chain.filter((c) => c.text).length;
    const loud = chain.length - text;
    if (loud > 0 && (text > 0 || loud >= ENV_ALONE_RUN)) {
      for (const c of chain) echo.add(c.word);
    }
    chain = [];
  };
  for (const w of own) {
    if (chain.length > 0 && w.startMs - chain.at(-1)!.word.startMs > TURN_GAP_MS) endChain();
    if (echo.has(w)) chain.push({ word: w, text: true });
    else if (bare(w.text) && follows(w, ENV_CORR)) chain.push({ word: w, text: false });
    else endChain();
  }
  endChain();
  return own.filter((w) => !echo.has(w));
}

function speechOf(words: WhisperWord[]): number {
  return words.reduce((sum, w) => sum + (w.endMs - w.startMs), 0);
}

export function buildTurns(words: Word[]): Turn[] {
  const turns: Turn[] = [];
  let open: { turn: Turn; texts: string[] } | null = null;
  const close = (): void => {
    if (!open) return;
    open.turn.text = open.texts.join(' ');
    turns.push(open.turn);
    open = null;
  };
  words.forEach((w, i) => {
    if (
      open &&
      (open.turn.speakerId !== w.speakerId || w.startMs - open.turn.endMs > TURN_GAP_MS)
    ) {
      close();
    }
    if (!open) {
      open = {
        turn: {
          speakerId: w.speakerId,
          startMs: w.startMs,
          endMs: w.endMs,
          text: '',
          firstWord: i,
          wordCount: 0,
        },
        texts: [],
      };
    }
    open.texts.push(w.text);
    open.turn.endMs = Math.max(open.turn.endMs, w.endMs);
    open.turn.wordCount++;
  });
  close();
  return turns;
}

const hasLetters = (text: string): boolean => /[\p{L}\p{N}]/u.test(text);
const SENTENCE_END = /[.?!]["')\]]*$/;

type Range = { first: number; end: number; afterCut?: boolean };

const spanMs = (words: Word[], r: Range): number =>
  words[r.end - 1]!.endMs - words[r.first]!.startMs;

const pieceBigEnough = (words: Word[], r: Range): boolean =>
  r.end - r.first >= MIN_PIECE_WORDS || spanMs(words, r) >= MIN_PIECE_MS;

const gapBefore = (words: Word[], b: number): number => words[b]!.startMs - words[b - 1]!.endMs;

/**
 * Cuts base turns where a different track genuinely speaks inside them, and cuts any piece
 * over MAX_PARAGRAPH_MS, then orders everything by time.  Pieces are contiguous word ranges of
 * one track, so firstWord and wordCount stay valid.  Cuts use track identity only, never the
 * speaker label of the other turn, so a wrong diarization label cannot shred a paragraph.
 */
export function cutTurns(words: Word[], turns: Turn[]): Turn[] {
  const out: Turn[] = [];
  // A right-hand fragment starts when the interjection does, so at equal start the
  // interjection goes first however long it runs.
  const rightFragments = new Set<Turn>();
  for (const t of turns) {
    const track = words[t.firstWord]!.track;
    let pieces: Range[] = [{ first: t.firstWord, end: t.firstWord + t.wordCount }];
    const inters = turns
      .filter((u) => {
        if (words[u.firstWord]!.track === track) return false;
        if (!(u.startMs > t.startMs && u.startMs < t.endMs)) return false;
        if (u.endMs - u.startMs > MAX_INTERJECTION_MS) return false;
        const n = words
          .slice(u.firstWord, u.firstWord + u.wordCount)
          .filter((w) => hasLetters(w.text)).length;
        return (
          n >= MIN_INTERJECTION_WORDS && (n >= 2 || u.endMs - u.startMs >= MIN_INTERJECTION_MS)
        );
      })
      .sort((a, b) => a.startMs - b.startMs);
    for (const u of inters) cutAtInterjection(words, pieces, u.startMs);
    pieces = capPieces(words, pieces);
    for (const r of pieces) {
      const turn = toTurn(words, t.speakerId, r);
      out.push(turn);
      if (r.afterCut) rightFragments.add(turn);
    }
  }
  return out.sort(
    (a, b) =>
      a.startMs - b.startMs ||
      Number(rightFragments.has(a)) - Number(rightFragments.has(b)) ||
      a.endMs - b.endMs ||
      (a.speakerId < b.speakerId ? -1 : a.speakerId > b.speakerId ? 1 : 0),
  );
}

function toTurn(words: Word[], speakerId: string, r: Range): Turn {
  const slice = words.slice(r.first, r.end);
  return {
    speakerId,
    startMs: slice[0]!.startMs,
    endMs: slice.reduce((e, w) => Math.max(e, w.endMs), 0),
    text: slice.map((w) => w.text).join(' '),
    firstWord: r.first,
    wordCount: r.end - r.first,
  };
}

/** Splits the piece holding startMs, in place. The right piece never starts before startMs. */
function cutAtInterjection(words: Word[], pieces: Range[], startMs: number): void {
  const idx = pieces.findIndex(
    (r) => words[r.first]!.startMs < startMs && words[r.end - 1]!.endMs > startMs,
  );
  if (idx < 0) return;
  const p = pieces[idx]!;
  let best = -1;
  let bestRank = 9;
  let firstAtOrAfter = -1;
  for (let b = p.first + 1; b < p.end; b++) {
    const w = words[b]!;
    if (w.startMs < startMs) continue;
    if (firstAtOrAfter < 0) firstAtOrAfter = b;
    if (w.startMs > startMs + CUT_WINDOW_MS) break;
    const rank = SENTENCE_END.test(words[b - 1]!.text.trim())
      ? 0
      : gapBefore(words, b) >= CUT_PAUSE_MS
        ? 1
        : b === firstAtOrAfter
          ? 2
          : 9;
    // Closest to the interjection; earlier on a tie (strict < keeps the earlier word).
    if (rank < bestRank) {
      best = b;
      bestRank = rank;
    }
  }
  if (best < 0) return;
  const left = { first: p.first, end: best };
  const right = { first: best, end: p.end, afterCut: true };
  if (!pieceBigEnough(words, left) || !pieceBigEnough(words, right)) return;
  pieces.splice(idx, 1, left, right);
}

function capPieces(words: Word[], pieces: Range[]): Range[] {
  const out: Range[] = [];
  const queue = [...pieces];
  while (queue.length > 0) {
    const p = queue.shift()!;
    if (spanMs(words, p) <= MAX_PARAGRAPH_MS || p.end - p.first < 2) {
      out.push(p);
      continue;
    }
    const mark = words[p.first]!.startMs + MAX_PARAGRAPH_MS;
    let best = -1;
    let bestRank = 9;
    let bestGap = -1;
    let nearest = p.first + 1;
    for (let b = p.first + 1; b < p.end; b++) {
      const w = words[b]!;
      if (Math.abs(w.startMs - mark) < Math.abs(words[nearest]!.startMs - mark)) nearest = b;
      if (w.startMs > mark || w.startMs < mark - CAP_WINDOW_MS) continue;
      const gap = gapBefore(words, b);
      const rank = SENTENCE_END.test(words[b - 1]!.text.trim()) ? 0 : gap >= CUT_PAUSE_MS ? 1 : 2;
      // Within a rank prefer the longer pause, then the later word (longer left piece).
      if (rank < bestRank || (rank === bestRank && gap >= bestGap)) {
        best = b;
        bestRank = rank;
        bestGap = gap;
      }
    }
    const at = best >= 0 ? best : nearest;
    queue.unshift({ first: p.first, end: at }, { first: at, end: p.end });
  }
  return out;
}
