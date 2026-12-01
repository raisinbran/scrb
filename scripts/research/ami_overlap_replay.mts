import { readdir, readFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  buildExportDocument,
  renderDocx,
  renderHtml,
  renderPdf,
  renderVtt,
} from '../../packages/export/src/index.js';
import type { ExportMeeting, ExportSegment } from '../../packages/export/src/index.js';
import { buildTurns, cutTurns } from '../../packages/transcription/src/finalPass.js';
import type { Turn, Word } from '../../packages/transcription/src/types.js';

export const AMI_MEETINGS = [
  'EN2002d',
  'ES2003c',
  'ES2004a',
  'IS1009a',
  'ES2014b',
  'ES2015c',
  'ES2016c',
  'TS3003a',
] as const;

const MAX_INTERJECTION_MS = 10_000;
const CUT_WINDOW_MS = 3_000;
const MIN_PIECE_MS = 2_000;
const MIN_PIECE_WORDS = 3;
const WORD_TAG = /<w\b([^>]*)>([\s\S]*?)<\/w>/g;
const ATTRIBUTE = /([\w:.-]+)="([^"]*)"/g;
const hasLetters = (text: string): boolean => /[\p{L}\p{N}]/u.test(text);

function pieceIsBigEnough(words: Word[], first: number, end: number): boolean {
  return (
    end - first >= MIN_PIECE_WORDS || words[end - 1]!.endMs - words[first]!.startMs >= MIN_PIECE_MS
  );
}

export interface ReplayMetrics {
  beforeRows: number;
  afterRows: number;
  longestBeforeSeconds: number;
  longestAfterSeconds: number;
  interjectionCuts: number;
  skippedPieceSize: number;
  skippedLongerThanLimit: number;
  skippedWindow: number;
  integrityByTrack: Record<
    'meeting' | 'mic',
    { lost: number; duplicated: number; reordered: number }
  >;
}

function decodeXml(text: string): string {
  return text
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (whole, name: string) => {
      if (name[0] === '#') {
        const hex = name[1]?.toLowerCase() === 'x';
        const number = Number.parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10);
        return Number.isFinite(number) ? String.fromCodePoint(number) : whole;
      }
      return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[name.toLowerCase()] ?? whole;
    })
    .trim();
}

export function wordsFromXml(xml: string, track: Word['track'], speakerId: string): Word[] {
  const words: Word[] = [];
  for (const match of xml.matchAll(WORD_TAG)) {
    const attrs = new Map([...match[1]!.matchAll(ATTRIBUTE)].map((item) => [item[1]!, item[2]!]));
    const startMs = Number(attrs.get('starttime')) * 1000;
    const endMs = Number(attrs.get('endtime')) * 1000;
    const text = decodeXml(match[2]!);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs || !text) continue;
    words.push({ text, startMs, endMs, confidence: 1, track, speakerId });
  }
  return words;
}

function longestSeconds(turns: readonly Turn[]): number {
  return turns.reduce((longest, turn) => Math.max(longest, (turn.endMs - turn.startMs) / 1000), 0);
}

function diagnoseCuts(words: Word[], base: Turn[], cut: Turn[]) {
  const tally = {
    interjectionCuts: 0,
    skippedPieceSize: 0,
    skippedLongerThanLimit: 0,
    skippedWindow: 0,
  };
  for (const turn of base) {
    const turnTrack = words[turn.firstWord]!.track;
    const end = turn.firstWord + turn.wordCount;
    const boundaries = cut
      .filter((item) => {
        const first = words[item.firstWord]!;
        return (
          first.track === turnTrack &&
          first.speakerId === turn.speakerId &&
          item.firstWord > turn.firstWord &&
          item.firstWord < end
        );
      })
      .map((item) => item.firstWord);
    const pending: { startMs: number; boundaryAvailable: boolean; matched: boolean }[] = [];
    for (const other of base) {
      if (words[other.firstWord]!.track === turnTrack) continue;
      if (!(other.startMs > turn.startMs && other.startMs < turn.endMs)) continue;
      const otherEnd = other.firstWord + other.wordCount;
      if (!words.slice(other.firstWord, otherEnd).some((word) => hasLetters(word.text))) continue;
      if (other.endMs - other.startMs > MAX_INTERJECTION_MS) {
        tally.skippedLongerThanLimit++;
        continue;
      }
      const windowBoundaries = Array.from(
        { length: Math.max(0, end - turn.firstWord - 1) },
        (_, i) => turn.firstWord + i + 1,
      ).filter((index) => {
        const start = words[index]!.startMs;
        return start >= other.startMs && start <= other.startMs + CUT_WINDOW_MS;
      });
      if (windowBoundaries.length === 0) {
        tally.skippedWindow++;
        continue;
      }
      const sizeViable = windowBoundaries.some(
        (index) =>
          pieceIsBigEnough(words, turn.firstWord, index) && pieceIsBigEnough(words, index, end),
      );
      if (!sizeViable) {
        tally.skippedPieceSize++;
        continue;
      }
      pending.push({ startMs: other.startMs, boundaryAvailable: true, matched: false });
    }
    for (const index of boundaries) {
      const start = words[index]!.startMs;
      const nearest = pending
        .filter(
          (candidate) =>
            !candidate.matched &&
            start >= candidate.startMs &&
            start <= candidate.startMs + CUT_WINDOW_MS,
        )
        .sort((a, b) => Math.abs(start - a.startMs) - Math.abs(start - b.startMs))[0];
      if (nearest) {
        nearest.matched = true;
        tally.interjectionCuts++;
      }
    }
    tally.skippedPieceSize += pending.filter(
      (candidate) => candidate.boundaryAvailable && !candidate.matched,
    ).length;
  }
  return tally;
}

function integrity(words: Word[], cut: Turn[]): ReplayMetrics['integrityByTrack'] {
  const result = {} as ReplayMetrics['integrityByTrack'];
  for (const track of ['meeting', 'mic'] as const) {
    const expected = words.flatMap((word, index) => (word.track === track ? [index] : []));
    const actual = cut.flatMap((turn) => {
      if (words[turn.firstWord]!.track !== track) return [];
      return Array.from({ length: turn.wordCount }, (_, index) => turn.firstWord + index);
    });
    const counts = new Map<number, number>();
    for (const index of actual) counts.set(index, (counts.get(index) ?? 0) + 1);
    const reordered = actual.filter((index, position) => index !== expected[position]).length;
    result[track] = {
      lost: expected.filter((index) => !counts.has(index)).length,
      duplicated: [...counts.values()].reduce((sum, count) => sum + Math.max(0, count - 1), 0),
      reordered,
    };
  }
  return result;
}

export function replayWords(words: Word[]): {
  words: Word[];
  base: Turn[];
  turns: Turn[];
  metrics: ReplayMetrics;
} {
  const sorted = [...words].sort(
    (a, b) =>
      (a.track === 'meeting' ? 0 : 1) - (b.track === 'meeting' ? 0 : 1) ||
      a.startMs - b.startMs ||
      a.speakerId.localeCompare(b.speakerId),
  );
  const base = buildTurns(sorted);
  const turns = cutTurns(sorted, base);
  const diagnostics = diagnoseCuts(sorted, base, turns);
  return {
    words: sorted,
    base,
    turns,
    metrics: {
      beforeRows: base.length,
      afterRows: turns.length,
      longestBeforeSeconds: longestSeconds(base),
      longestAfterSeconds: longestSeconds(turns),
      ...diagnostics,
      integrityByTrack: integrity(sorted, turns),
    },
  };
}

async function readMeetingWords(wordsDir: string, meeting: string, you: string) {
  const files = (await readdir(wordsDir))
    .filter((name) => name.startsWith(`${meeting}.`) && name.endsWith('.words.xml'))
    .sort();
  const speakers = files.map((file) => basename(file).split('.')[1]!).sort();
  if (speakers.length !== 4)
    throw new Error(`${meeting}: expected four participant word files; found ${speakers.length}`);
  if (!speakers.includes(you)) throw new Error(`${meeting}: participant ${you} is not present`);
  const all: Word[] = [];
  for (const file of files) {
    const participant = basename(file).split('.')[1]!;
    const track = participant === you ? 'mic' : 'meeting';
    const speakerId = track === 'mic' ? 'you' : `participant-${participant}`;
    all.push(...wordsFromXml(await readFile(resolve(wordsDir, file), 'utf8'), track, speakerId));
  }
  return { words: all, speakers };
}

function exportMeeting(words: Word[], turns: Turn[], participants: string[]): ExportMeeting {
  const segments: ExportSegment[] = turns.map((turn) => ({
    speakerId: turn.speakerId,
    startMs: turn.startMs,
    parts: words.slice(turn.firstWord, turn.firstWord + turn.wordCount).map((word) => ({
      text: word.text,
      startMs: word.startMs,
      endMs: word.endMs,
    })),
  }));
  const speakerIds = [
    ...new Set(
      segments.map((segment) => segment.speakerId).filter((id): id is string => id !== null),
    ),
  ];
  const maxEnd = turns.reduce((end, turn) => Math.max(end, turn.endMs), 0);
  return {
    title: 'Public AMI overlap replay',
    startedAt: '2000-01-01T00:00:00Z',
    durationMs: maxEnd,
    speakers: speakerIds.map((id) => ({
      id,
      name:
        id === 'you'
          ? 'You'
          : `Participant ${participants.find((person) => `participant-${person}` === id) ?? 'Other'}`,
    })),
    segments,
  };
}

function adjacentSpeakerRows(segments: readonly ExportSegment[]): number {
  let adjacent = 0;
  for (let index = 1; index < segments.length; index++) {
    if (segments[index - 1]!.speakerId === segments[index]!.speakerId) adjacent++;
  }
  return adjacent;
}

async function exportMetrics(words: Word[], turns: Turn[], participants: string[]) {
  const meeting = exportMeeting(words, turns, participants);
  const request = {
    scope: 'transcript' as const,
    transcript: { title: false, date: false, duration: false },
  };
  const document = buildExportDocument(meeting, request);
  const layoutRows = document.blocks.filter(
    (block) => block.kind === 'paragraph' && block.role === 'utterance',
  ).length;
  const html = renderHtml(document);
  const docx = await renderDocx(document);
  let pdfPrintHtml = '';
  await renderPdf(document, async (input) => {
    pdfPrintHtml = input;
    return new Uint8Array();
  });
  const vtt = renderVtt(meeting);
  const cues = vtt.split(/\n\n+/).filter((block) => /^\d+\n/m.test(block));
  const voices = cues.map((cue) => cue.match(/<v ([^>]+)>/)?.[1] ?? '');
  const adjacentSameSpeakerCues = voices
    .slice(1)
    .filter((voice, index) => voice === voices[index]).length;
  return {
    layoutRows,
    adjacentSameSpeakerRows: adjacentSpeakerRows(meeting.segments),
    htmlRows: (html.match(/<p class="utterance">/g) ?? []).length,
    docxBytes: docx.byteLength,
    pdfPrintCallbackCalled: pdfPrintHtml.length > 0,
    pdfHtmlRows: (pdfPrintHtml.match(/<p class="utterance">/g) ?? []).length,
    vttCues: cues.length,
    adjacentSameSpeakerCues,
  };
}

function formatRow(label: string, result: ReplayMetrics): string {
  const track = (name: 'meeting' | 'mic') => {
    const item = result.integrityByTrack[name];
    return `${item.lost}/${item.duplicated}/${item.reordered}`;
  };
  return `| ${label} | ${result.beforeRows} | ${result.afterRows} | ${result.longestBeforeSeconds.toFixed(1)} | ${result.longestAfterSeconds.toFixed(1)} | ${result.interjectionCuts} | ${result.skippedPieceSize} | ${result.skippedLongerThanLimit} | ${result.skippedWindow} | ${track('meeting')} | ${track('mic')} |`;
}

export async function runReplay(wordsDir: string) {
  const results: {
    meeting: string;
    you: string;
    words: Word[];
    turns: Turn[];
    metrics: ReplayMetrics;
  }[] = [];
  for (const meeting of AMI_MEETINGS) {
    const { words, speakers } = await readMeetingWords(wordsDir, meeting, 'A');
    const replay = replayWords(words);
    results.push({
      meeting,
      you: 'A',
      words: replay.words,
      turns: replay.turns,
      metrics: replay.metrics,
    });
    if (meeting === 'EN2002d' || meeting === 'ES2003c') {
      const alternate = await readMeetingWords(wordsDir, meeting, 'B');
      const second = replayWords(alternate.words);
      results.push({
        meeting: `${meeting} alternate`,
        you: 'B',
        words: second.words,
        turns: second.turns,
        metrics: second.metrics,
      });
    }
    void speakers;
  }
  return results;
}

async function main(): Promise<void> {
  const wordsDir = process.argv[2];
  if (!wordsDir)
    throw new Error(
      'usage: node --import tsx scripts/research/ami_overlap_replay.mts <ami-annotations/words>',
    );
  const results = await runReplay(resolve(wordsDir));
  console.log(
    '| Meeting / mic participant | Rows before | Rows after | Longest before (s) | Longest after (s) | Interjection cuts | Skipped: piece size | Skipped: >10 s | Skipped: window | Meeting lost/duplicate/reordered | Mic lost/duplicate/reordered |',
  );
  console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |');
  for (const item of results) console.log(formatRow(`${item.meeting} (${item.you})`, item.metrics));
  const sample = results.find((item) => item.meeting === 'ES2003c' && item.you === 'A')!;
  console.log('\nExport check (ES2003c; transcript text suppressed):');
  console.log(
    JSON.stringify(await exportMetrics(sample.words, sample.turns, ['A', 'B', 'C', 'D'])),
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main();
}
