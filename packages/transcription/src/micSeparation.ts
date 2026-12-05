import {
  assignSpeakers,
  dot,
  relabelClusters,
  unit,
  type RawCluster,
  type Span,
} from './speakers.js';
import type { RawSegment } from './sherpa.js';
import type { FinalSpeaker } from './types.js';

/**
 * Kill switch for separating voices on the microphone track
 * (docs/plans/mic-track-speaker-separation-20261128.md, slice 1).  Off: every mic word is "You".
 */
export const MIC_SEPARATION = false;

export const MIC_UNSURE_ID = 'mic-unsure';
export const MIC_UNSURE_LABEL = 'Speaker ?';

/** Mic-derived voices stay out of voices.json, profile matching and learning. */
export const isMicVoiceId = (id: string): boolean => id.startsWith('mic-');

export const MIC_RULES = {
  /** Split line to You, and the AMI-validated short-merge line. */
  micSplitLine: 0.4,
  mergeLine: 0.7,
  minSpeakerMs: 30_000,
  shortSpeakerMs: 10_000,
  /** A cluster with less of its time under kept words than this is room bleed, not a voice. */
  minCoverage: 0.5,
  /** A short voice needs this many stretches of at least `stretchMs`. */
  minStretches: 2,
  stretchMs: 1500,
  micEchoLine: 0.6,
  echoOverlap: 0.6,
  ambiguousOverlap: 0.3,
  micRecoverLine: 0.4,
  /** Enrolled owner voice (docs/plans/mic-self-voice-20261129.md); used only when `selfVoice` is given. */
  selfLine: 0.6,
  /** Candidate B: segments of a You cluster below this cosine to the self voice are split out. 0 = off. */
  selfRejectLine: 0,
  /** Weight of the enrolled vector in the owner centroid used for short turns. */
  selfBlend: 0.5,
  /**
   * A cluster needs this much kept speech to be matched to the self voice.  Experimental 5 s;
   * the plan's starting value is 10 s (shortSpeakerMs).  Dev numbers should be read with that gap.
   */
  selfMinMs: 5000,
  /** Short turns: a cosine to the self voice at or above this is You (0 = use the centroid rule). */
  selfShortLine: 0,
  /** Short turns between this and `selfShortLine` are uncertain, whatever voice they were given (0 = off). */
  selfShortLow: 0,
  /** Small clusters clearly not the owner (cosine to the self voice below this) are uncertain, not You (0 = off). */
  selfUnsureLine: 0,
  micMargin: 0.15,
  shortTurnMinMs: 400,
  shortTurnMaxMs: 1500,
  shortTurnGapMs: 700,
  /** The sidecar needs this much audio to embed (scrb-sherpa.cpp). */
  embedFloorMs: 1000,
} as const;

export interface MicWord {
  startMs: number;
  endMs: number;
}

export interface MicShortTurn {
  /** Indices into the kept mic words, first to last. */
  first: number;
  last: number;
  /** Seconds, padded to the sidecar's embedding floor. */
  start: number;
  end: number;
}

/** Runs of kept mic words 0.4 to 1.5 s long: the candidates for rule 1b. */
export function micShortTurns(words: readonly MicWord[]): MicShortTurn[] {
  const out: MicShortTurn[] = [];
  let first = 0;
  const flush = (last: number): void => {
    const start = words[first]!.startMs;
    const end = words[last]!.endMs;
    const len = end - start;
    if (len < MIC_RULES.shortTurnMinMs || len > MIC_RULES.shortTurnMaxMs) return;
    const pad = Math.max(0, MIC_RULES.embedFloorMs - len) / 2;
    const from = Math.max(0, start - pad);
    out.push({
      first,
      last,
      start: from / 1000,
      end: (from + Math.max(len, MIC_RULES.embedFloorMs)) / 1000,
    });
  };
  for (let i = 1; i < words.length; i++) {
    if (words[i]!.startMs - words[i - 1]!.endMs > MIC_RULES.shortTurnGapMs) {
      flush(i - 1);
      first = i;
    }
  }
  if (words.length > 0) flush(words.length - 1);
  return out;
}

export interface MicDecisionInput {
  raw: RawSegment[];
  embedded: { segment: RawSegment; vector: number[] }[];
  /** Kept (non-echo) mic words, in the order they will be stored. */
  words: readonly MicWord[];
  /** Embeddings of `micShortTurns(words)`, same order; null where none came back. */
  shortTurnVectors?: readonly (number[] | null)[];
  meeting?: { speakers: readonly FinalSpeaker[]; spans: readonly Span[] };
  /** Meeting speakers already numbered; extra mic voices continue the numbering. */
  meetingSpeakerCount: number;
  /** Evaluation only: overrides of `MIC_RULES` (tuning on the development split). */
  rules?: Partial<Record<keyof typeof MIC_RULES, number>>;
  /** The enrolled owner voice (unit or not; normalised here). Absent: dominant voice is You. */
  selfVoice?: readonly number[];
}

export interface MicDiagnostics {
  micClustersBefore: number;
  micClustersAfter: number;
  micClusterSecondsBefore: string;
  micClosestSimilarity: number;
  micUncertainWords: number;
}

export interface MicDecision {
  /** One speaker id per kept word. */
  ids: string[];
  /** Extra mic voices (not You), without embeddings so nothing can reach voices.json. */
  speakers: FinalSpeaker[];
  diagnostics: MicDiagnostics;
}

const overlapMs = (a0: number, a1: number, b0: number, b1: number): number =>
  Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

function coveredMs(seg: RawSegment, words: readonly MicWord[]): number {
  const s = seg.start * 1000;
  const e = seg.end * 1000;
  let sum = 0;
  for (const w of words) {
    if (w.endMs < s) continue;
    if (w.startMs > e) break;
    sum += overlapMs(s, e, w.startMs, w.endMs);
  }
  return sum;
}

function joinSeconds(ms: number[]): string {
  return [...ms]
    .sort((a, b) => b - a)
    .map((v) => Math.round(v / 1000))
    .join(':')
    .slice(0, 64);
}

/**
 * Pure decision for the mic track.  Returns null when no second voice is established, in which
 * case the caller keeps today's all-"You" result exactly.
 */
export function decideMicSpeakers(input: MicDecisionInput): MicDecision | null {
  const { words } = input;
  let { raw, embedded } = input;
  if (words.length === 0) return null;
  const R = { ...MIC_RULES, ...input.rules };
  // An absent or unusable enrolled vector (empty, non-finite, zero, or of another dimension than the
  // embeddings) means slice 1 behaviour; a usable one is never overridden by the dominant voice.
  const dim = input.embedded[0]?.vector.length;
  const usable =
    !!input.selfVoice &&
    input.selfVoice.length > 0 &&
    input.selfVoice.every(Number.isFinite) &&
    input.selfVoice.some((x) => x !== 0) &&
    (dim === undefined || dim === input.selfVoice.length);
  const S = usable ? unit([...input.selfVoice!]) : null;
  if (raw.length === 0) {
    // Enrolled but no diarization spans: nothing supports You, so every word is uncertain.
    return S
      ? {
          ids: words.map(() => MIC_UNSURE_ID),
          speakers: [
            {
              id: MIC_UNSURE_ID,
              label: MIC_UNSURE_LABEL,
              speechMs: words.reduce((t, w) => t + w.endMs - w.startMs, 0),
              embeddingSegments: 0,
            },
          ],
          diagnostics: {
            micClustersBefore: 0,
            micClustersAfter: 0,
            micClusterSecondsBefore: '',
            micClosestSimilarity: -1,
            micUncertainWords: words.length,
          },
        }
      : null;
  }
  if (S && R.selfRejectLine > 0) ({ raw, embedded } = splitRejected(raw, embedded, S, R));

  interface C extends RawCluster {
    total: number;
    sum: number[] | null;
    stretches: number;
  }
  const clusters = new Map<number, C>();
  for (const s of raw) {
    const cov = coveredMs(s, words);
    const c = clusters.get(s.speaker) ?? {
      raw: s.speaker,
      speechMs: 0,
      embedding: null,
      embeddedSegments: 0,
      total: 0,
      sum: null,
      stretches: 0,
    };
    c.total += (s.end - s.start) * 1000;
    c.speechMs += cov;
    if (cov >= R.stretchMs) c.stretches++;
    clusters.set(s.speaker, c);
  }
  const bleed = new Set<number>();
  for (const c of clusters.values()) if (c.speechMs < R.minCoverage * c.total) bleed.add(c.raw);
  for (const { segment, vector } of embedded) {
    const c = clusters.get(segment.speaker);
    if (!c) continue;
    const weight = segment.end - segment.start;
    c.sum ??= vector.map(() => 0);
    for (let i = 0; i < vector.length; i++) c.sum[i]! += vector[i]! * weight;
    c.embeddedSegments++;
  }
  for (const c of clusters.values()) if (c.sum) c.embedding = unit(c.sum);

  const live = [...clusters.values()].filter((c) => !bleed.has(c.raw));
  const map = relabelClusters(live, {
    minSpeakerMs: R.minSpeakerMs,
    shortSpeakerMs: R.shortSpeakerMs,
    shortMergeLine: R.micSplitLine,
    mergeLine: R.mergeLine,
  });
  const groupsByIndex = new Map<number, C[]>();
  for (const c of live) {
    const i = map.get(c.raw) ?? 0;
    groupsByIndex.set(i, [...(groupsByIndex.get(i) ?? []), c]);
  }
  const centroid = (cs: C[]): number[] | null => {
    const sum = cs.reduce<number[] | null>((acc, c) => {
      if (!c.embedding) return acc;
      const v = c.embedding.map((x) => (x * c.speechMs) / 1000);
      return acc ? acc.map((x, i) => x + v[i]!) : v;
    }, null);
    return sum ? unit(sum) : null;
  };
  // Without a self voice the biggest group is You; with one, every group that matches it is.
  const youSet = new Set<number>();
  if (!S) youSet.add(0);
  else {
    for (const [idx, cs] of groupsByIndex) {
      const v = centroid(cs);
      const ms = cs.reduce((t, c) => t + c.speechMs, 0);
      if (v && ms >= R.selfMinMs && dot(v, S) >= R.selfLine) youSet.add(idx);
    }
  }
  // -1 when no group matches, so it can never alias the first guest group.
  const youIdx = youSet.size > 0 ? [...youSet][0]! : -1;
  const noYou = youSet.size === 0;
  const youGroups = [...youSet].flatMap((i) => groupsByIndex.get(i) ?? []);
  const clusterYou = centroid(youGroups);
  const youCentroid = S
    ? unit(
        (clusterYou ?? S).map(
          (x, i) => x * (clusterYou ? 1 - R.selfBlend : 0) + S[i]! * (clusterYou ? R.selfBlend : 1),
        ),
      )
    : clusterYou;
  const fallbackId = noYou ? MIC_UNSURE_ID : 'you';

  const meetingSpeakers = input.meeting?.speakers.filter((s) => s.embedding) ?? [];
  const status = new Map<number, 'voice' | 'you' | 'unsure'>();
  const centroids = new Map<number, number[]>();
  if (youCentroid && youSet.size > 0) centroids.set(youIdx, youCentroid);
  for (const [idx, cs] of groupsByIndex) {
    if (youSet.has(idx)) continue;
    const speechMs = cs.reduce((s, c) => s + c.speechMs, 0);
    const stretches = cs.reduce((s, c) => s + c.stretches, 0);
    const v = centroid(cs);
    const sim = v && S ? dot(v, S) : v && youCentroid ? dot(v, youCentroid) : 1;
    const established =
      !!v &&
      sim < (S ? R.selfLine : R.micSplitLine) &&
      (speechMs >= R.minSpeakerMs || (speechMs >= R.shortSpeakerMs && stretches >= R.minStretches));
    if (!established) {
      const clearlyNotOwner =
        !!S && R.selfUnsureLine > 0 && !!v && sim < R.selfUnsureLine && speechMs >= R.selfMinMs;
      status.set(idx, noYou || clearlyNotOwner ? 'unsure' : 'you');
      continue;
    }
    // Time-aligned bleed rule: similarity alone never discards a voice.
    let echoSim = -1;
    let overlap = 0;
    for (const m of meetingSpeakers) {
      const ms = dot(v, m.embedding!);
      if (ms <= echoSim) continue;
      echoSim = ms;
      let total = 0;
      let both = 0;
      for (const c of cs) {
        for (const s of raw) {
          if (s.speaker !== c.raw) continue;
          const a = s.start * 1000;
          const b = s.end * 1000;
          total += b - a;
          for (const sp of input.meeting!.spans) {
            if (sp.speakerId === m.id) both += overlapMs(a, b, sp.startMs, sp.endMs);
          }
        }
      }
      overlap = total > 0 ? both / total : 0;
    }
    if (echoSim >= R.micEchoLine && overlap >= R.echoOverlap)
      status.set(idx, noYou ? 'unsure' : 'you');
    else if (
      (echoSim >= R.micSplitLine && echoSim < R.micEchoLine && overlap >= R.ambiguousOverlap) ||
      (echoSim >= R.micEchoLine && overlap >= R.ambiguousOverlap && overlap < R.echoOverlap)
    )
      status.set(idx, 'unsure');
    else {
      status.set(idx, 'voice');
      centroids.set(idx, v);
    }
  }
  const voiceIdx = [...status].filter(([, s]) => s === 'voice').map(([i]) => i);
  const diagBase = {
    micClustersBefore: clusters.size,
    micClusterSecondsBefore: joinSeconds([...clusters.values()].map((c) => c.speechMs)),
    micClosestSimilarity: closest([...centroids.values()]),
  };
  // With an enrolled owner, uncertain groups are kept (never dropped back to You).
  const anyUnsure = [...status.values()].includes('unsure');
  if (voiceIdx.length === 0 && !noYou && !(S && anyUnsure)) return null;

  // Ids by size, biggest first.
  const size = (i: number): number => groupsByIndex.get(i)!.reduce((s, c) => s + c.speechMs, 0);
  voiceIdx.sort((a, b) => size(b) - size(a));
  const idOf = new Map<number, string>([...youSet].map((i) => [i, 'you'] as const));
  voiceIdx.forEach((i, k) => idOf.set(i, `mic-${k + 1}`));
  for (const [i, s] of status) {
    if (s === 'you') idOf.set(i, 'you');
    else if (s === 'unsure') idOf.set(i, MIC_UNSURE_ID);
  }
  const spans: Span[] = raw
    .filter((s) => !bleed.has(s.speaker))
    .map((s) => ({
      startMs: Math.round(s.start * 1000),
      endMs: Math.round(s.end * 1000),
      speakerId: idOf.get(map.get(s.speaker) ?? youIdx) ?? fallbackId,
    }))
    .sort((a, b) => a.startMs - b.startMs);
  const ids = assignSpeakers([...words], spans, fallbackId);

  // Rule 1b: short turns folded into You are compared with every established voice.
  const turns = micShortTurns(words);
  const idByCentroid = [...centroids.keys()].map((i) => [idOf.get(i)!, centroids.get(i)!] as const);
  turns.forEach((t, k) => {
    const v = input.shortTurnVectors?.[k];
    if (!v) return;
    let all = true;
    for (let i = t.first; i <= t.last; i++) if (ids[i] !== 'you') all = false;
    // With an enrolled voice every short turn is re-examined, not only those folded into You.
    if (!all && !(S && R.selfShortLine > 0)) return;
    if (S && R.selfShortLine > 0) {
      // With an enrolled voice a short turn is judged against it directly.
      const toOwner = dot(unit([...v]), S);
      const others = idByCentroid
        .filter(([id]) => id !== 'you')
        .map(([id, c]) => [id, dot(v, c)] as const)
        .sort((a, b) => b[1] - a[1]);
      const o1 = others[0];
      const o2 = others[1];
      const pickSelf =
        toOwner >= R.selfShortLine
          ? 'you'
          : o1 && o1[1] >= R.micRecoverLine && (!o2 || o1[1] - o2[1] >= R.micMargin)
            ? o1[0]
            : MIC_UNSURE_ID;
      if (R.selfShortLow > 0 && toOwner >= R.selfShortLow && toOwner < R.selfShortLine) {
        for (let i = t.first; i <= t.last; i++) ids[i] = MIC_UNSURE_ID;
        return;
      }
      // A turn already given to another voice keeps it unless it clearly matches the owner.
      if (!all && pickSelf !== 'you') return;
      for (let i = t.first; i <= t.last; i++) ids[i] = pickSelf;
      return;
    }
    const ranked = idByCentroid
      .map(([id, c]) => [id, dot(v, c)] as const)
      .sort((a, b) => b[1] - a[1]);
    const best = ranked[0];
    const second = ranked[1];
    const pick =
      best && best[1] >= R.micRecoverLine && (!second || best[1] - second[1] >= R.micMargin)
        ? best[0]
        : MIC_UNSURE_ID;
    for (let i = t.first; i <= t.last; i++) ids[i] = pick;
  });

  const ms = new Map<string, number>();
  words.forEach((w, i) => ms.set(ids[i]!, (ms.get(ids[i]!) ?? 0) + (w.endMs - w.startMs)));
  const speakers: FinalSpeaker[] = [];
  voiceIdx.forEach((_, k) => {
    const id = `mic-${k + 1}`;
    if (!ms.has(id)) return;
    speakers.push({
      id,
      label: `Speaker ${Math.max(input.meetingSpeakerCount, 1) + 1 + k}`,
      speechMs: ms.get(id)!,
      embeddingSegments: 0,
    });
  });
  if (ms.has(MIC_UNSURE_ID)) {
    speakers.push({
      id: MIC_UNSURE_ID,
      label: MIC_UNSURE_LABEL,
      speechMs: ms.get(MIC_UNSURE_ID)!,
      embeddingSegments: 0,
    });
  }
  return {
    ids,
    speakers,
    diagnostics: {
      ...diagBase,
      micClustersAfter: 1 + voiceIdx.length,
      micUncertainWords: ids.filter((i) => i === MIC_UNSURE_ID).length,
    },
  };
}

function closest(vs: number[][]): number {
  let best = -1;
  for (let i = 0; i < vs.length; i++)
    for (let j = i + 1; j < vs.length; j++) best = Math.max(best, dot(vs[i]!, vs[j]!));
  return Math.round(best * 100) / 100;
}

/**
 * Candidate B: inside a cluster that matches the self voice, a segment of 1.5 s or more that is
 * clearly not the owner becomes a cluster of its own, so a guest fused into the owner's cluster
 * can still be found.  Segment ids are matched by start and end.
 */
function splitRejected(
  raw: RawSegment[],
  embedded: { segment: RawSegment; vector: number[] }[],
  S: number[],
  R: Record<string, number>,
): { raw: RawSegment[]; embedded: { segment: RawSegment; vector: number[] }[] } {
  const sums = new Map<number, number[]>();
  for (const { segment, vector } of embedded) {
    const w = segment.end - segment.start;
    const sum = sums.get(segment.speaker) ?? vector.map(() => 0);
    for (let i = 0; i < vector.length; i++) sum[i]! += vector[i]! * w;
    sums.set(segment.speaker, sum);
  }
  const owner = new Set<number>();
  for (const [k, sum] of sums) if (dot(unit(sum), S) >= R['selfLine']!) owner.add(k);
  const moved = new Map<string, number>();
  const nextEmbedded = embedded.map((e) => {
    if (!owner.has(e.segment.speaker) || dot(unit(e.vector), S) >= R['selfRejectLine']!) return e;
    const id = 100_000 + e.segment.speaker;
    moved.set(`${e.segment.start}:${e.segment.end}:${e.segment.speaker}`, id);
    return { segment: { ...e.segment, speaker: id }, vector: e.vector };
  });
  const nextRaw = raw.map((s) => {
    const id = moved.get(`${s.start}:${s.end}:${s.speaker}`);
    return id === undefined ? s : { ...s, speaker: id };
  });
  return { raw: nextRaw, embedded: nextEmbedded };
}
