import { randomUUID } from 'node:crypto';
import { lstat, open, readFile, readdir, realpath, rename, rm } from 'node:fs/promises';
import { basename, isAbsolute, join, relative, sep } from 'node:path';
import { readPages, readSealedGaps } from '@scrb/app-core';
import type { MeetingStatus } from '@scrb/contracts';
import { meetingPaths } from '@scrb/storage';
import { ensureImportedTiming } from './imported-timing.ts';
import { oggCrc, wavHeader, WorkerProcess, type ToolPaths } from '@scrb/transcription';

const rate = 48_000;
const headerBytes = 44;
const tracks = ['microphone', 'meeting'] as const;
type Span = { startNs: number; endNs: number };
type Chunk = Span & { file: string; preSkip: number };
type Timeline = { chunks: Chunk[]; gaps: Span[]; endNs: number };

export interface AudioExportRequest {
  exportId: string;
  meetingId: string;
  format: 'wav';
  microphone: boolean;
  meeting: boolean;
  mixed: boolean;
}

export type AudioExportResult =
  | { status: 'saved'; fileNames: string[] }
  | { status: 'cancelled' }
  | { status: 'failed'; message: string };

const frames = (ns: number) => Math.round((ns / 1e9) * rate);

async function exists(path: string) {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

function validSpan(span: Span) {
  return (
    Number.isSafeInteger(span.startNs) &&
    Number.isSafeInteger(span.endNs) &&
    span.startNs >= 0 &&
    span.endNs >= span.startNs
  );
}

export async function loadAudioTimeline(folder: string, signal: AbortSignal): Promise<Timeline> {
  if (!(await exists(folder))) return { chunks: [], gaps: [], endNs: 0 };
  const manifest = join(folder, 'chunks.json');
  if (await exists(manifest)) {
    await ensureImportedTiming(folder);
    const timeline = JSON.parse(await readFile(manifest, 'utf8')) as Timeline;
    if (
      !validSpan({ startNs: 0, endNs: timeline.endNs }) ||
      timeline.chunks.some(
        (chunk) =>
          !validSpan(chunk) ||
          !/^(?:damaged\/)?\d{6}\.opus(?:\.part)?$/.test(chunk.file) ||
          !Number.isInteger(chunk.preSkip) ||
          chunk.preSkip < 0 ||
          chunk.preSkip > 65535,
      ) ||
      timeline.gaps.some((gap) => !validSpan(gap))
    ) {
      throw new Error('Invalid audio timeline');
    }
    return timeline;
  }
  const chunks: Chunk[] = [];
  for (const file of await readdir(folder)) {
    signal.throwIfAborted();
    if (!/^\d{6}\.opus$/.test(file)) continue;
    const data = await readFile(join(folder, file));
    const pages = readPages(data);
    const [head, tags] = pages;
    const last = pages.at(-1);
    if (
      !head ||
      !tags ||
      !last ||
      tags === last ||
      !(last.flags & 4) ||
      data.toString('ascii', head.bodyStart, head.bodyStart + 8) !== 'OpusHead' ||
      data.toString('ascii', tags.bodyStart, tags.bodyStart + 8) !== 'OpusTags'
    ) {
      throw new Error('Unreadable audio chunk');
    }
    const preSkip = data.readUInt16LE(head.bodyStart + 10);
    const startNs = readTaggedStart(data.subarray(tags.bodyStart, tags.end));
    const endNs = startNs + Math.round((Math.max(0, Number(last.granule) - preSkip) / rate) * 1e9);
    if (!validSpan({ startNs, endNs })) throw new Error('Invalid audio chunk timing');
    chunks.push({ file, preSkip, startNs, endNs });
  }
  return { chunks, gaps: [], endNs: Math.max(0, ...chunks.map((chunk) => chunk.endNs)) };
}

function readTaggedStart(tags: Buffer) {
  let offset = 12 + tags.readUInt32LE(8);
  const count = tags.readUInt32LE(offset);
  offset += 4;
  for (let index = 0; index < count; index++) {
    const length = tags.readUInt32LE(offset);
    offset += 4;
    if (offset + length > tags.length) break;
    const comment = tags.toString('utf8', offset, offset + length);
    if (/^START_NS=\d+$/.test(comment)) return Number(comment.slice(9));
    offset += length;
  }
  throw new Error('Missing audio chunk timing');
}

export function applyOpusPreSkip(data: Buffer, preSkip: number) {
  const [head] = readPages(data);
  if (
    !head ||
    data.toString('ascii', head.bodyStart, head.bodyStart + 8) !== 'OpusHead' ||
    head.bodyStart + 12 > head.end
  )
    throw new Error('Unreadable Opus header');
  if (data.readUInt16LE(head.bodyStart + 10) === preSkip) return data;
  const copy = Buffer.from(data);
  copy.writeUInt16LE(preSkip, head.bodyStart + 10);
  copy.writeUInt32LE(0, 22);
  copy.writeUInt32LE(oggCrc(copy.subarray(0, head.end)), 22);
  return copy;
}

type Decode = (path: string, preSkip: number, signal: AbortSignal) => Promise<Buffer>;

export function bundledDecoder(tools: ToolPaths): Decode {
  return async (path, preSkip, signal) => {
    const data = applyOpusPreSkip(await readFile(path), preSkip);
    signal.throwIfAborted();
    const worker = new WorkerProcess({
      name: 'ffmpeg',
      command: tools.ffmpeg,
      args: [
        '-nostdin',
        '-v',
        'error',
        '-f',
        'ogg',
        '-i',
        'pipe:0',
        '-ac',
        '1',
        '-ar',
        String(rate),
        '-f',
        's16le',
        'pipe:1',
      ],
      stdin: true,
      signal,
    });
    const input = new Promise<void>((resolve, reject) => {
      worker.stdin.once('error', reject);
      worker.stdin.end(data, resolve);
    });
    const output: Buffer[] = [];
    const [sent, received, exit] = await Promise.allSettled([
      input,
      (async () => {
        for await (const part of worker.stdout as AsyncIterable<Buffer>) output.push(part);
      })(),
      worker.done,
    ]);
    signal.throwIfAborted();
    if (
      sent.status === 'rejected' ||
      received.status === 'rejected' ||
      exit.status !== 'fulfilled' ||
      exit.value.code !== 0 ||
      !output.length
    ) {
      throw new Error('Audio could not be decoded');
    }
    return Buffer.concat(output);
  };
}

async function writeTrack(
  path: string,
  folder: string,
  timeline: Timeline,
  length: number,
  decode: Decode,
  signal: AbortSignal,
  onChunk: () => void,
) {
  const file = await open(path, 'wx');
  try {
    await file.writeFile(wavHeader(length * 2, rate));
    await file.truncate(headerBytes + length * 2);
    const chunks = [...timeline.chunks].sort((a, b) => a.startNs - b.startNs);
    const gaps = [...timeline.gaps].sort((a, b) => a.startNs - b.startNs);
    let firstGap = 0;
    let writtenThrough = 0;
    for (const chunk of chunks) {
      signal.throwIfAborted();
      const pcm = await decode(join(folder, chunk.file), chunk.preSkip, signal);
      signal.throwIfAborted();
      const start = frames(chunk.startNs);
      const end = Math.min(frames(chunk.endNs), start + Math.floor(pcm.length / 2));
      let cursor = Math.max(writtenThrough, start);
      while (firstGap < gaps.length && frames(gaps[firstGap]!.endNs) <= cursor) firstGap++;
      for (let index = firstGap; index < gaps.length; index++) {
        const gap = gaps[index]!;
        const gapStart = frames(gap.startNs);
        if (gapStart >= end) break;
        if (cursor < gapStart) {
          await file.write(
            pcm,
            (cursor - start) * 2,
            (gapStart - cursor) * 2,
            headerBytes + cursor * 2,
          );
        }
        cursor = Math.max(cursor, frames(gap.endNs));
      }
      if (cursor < end) {
        await file.write(pcm, (cursor - start) * 2, (end - cursor) * 2, headerBytes + cursor * 2);
      }
      writtenThrough = Math.max(writtenThrough, end);
      onChunk();
    }
  } finally {
    await file.close();
  }
}

const mixBlock = rate;
async function writeMix(
  path: string,
  inputs: string[],
  length: number,
  signal: AbortSignal,
  onBlock: () => void,
) {
  const output = await open(path, 'wx');
  const readers: Awaited<ReturnType<typeof open>>[] = [];
  try {
    for (const source of inputs) readers.push(await open(source, 'r'));
    await output.writeFile(wavHeader(length * 2, rate));
    const block = Buffer.alloc(mixBlock * 2);
    const samples = readers.map(() => Buffer.alloc(block.length));
    for (let offset = 0; offset < length; offset += mixBlock) {
      signal.throwIfAborted();
      const bytes = Math.min(mixBlock, length - offset) * 2;
      for (const [index, reader] of readers.entries()) {
        await reader.read(samples[index]!, 0, bytes, headerBytes + offset * 2);
      }
      for (let byte = 0; byte < bytes; byte += 2) {
        const total = samples.reduce((sum, data) => sum + data.readInt16LE(byte), 0);
        // Half-scale leaves room for two full-scale, in-phase tracks.
        block.writeInt16LE(Math.round(total / 2), byte);
      }
      await output.write(block, 0, bytes);
      onBlock();
    }
  } finally {
    await Promise.all([...readers, output].map((file) => file.close()));
  }
}

export interface AudioExportMeeting {
  folder: string;
  status: MeetingStatus;
  durationMs: number;
}

export function canExportAudio(status: MeetingStatus) {
  return status === 'ready' || status === 'recovered' || status === 'transcriptionFailed';
}

export async function saveAudioWav(
  meeting: AudioExportMeeting,
  destination: string,
  request: AudioExportRequest,
  decode: Decode,
  signal: AbortSignal,
  progress: (fraction: number) => void,
) {
  signal.throwIfAborted();
  const paths = meetingPaths(meeting.folder);
  const audio = await realpath(paths.audio);
  destination = await realpath(destination);
  const insideAudio = relative(audio, destination);
  if (
    !insideAudio ||
    (!isAbsolute(insideAudio) && insideAudio !== '..' && !insideAudio.startsWith(`..${sep}`))
  ) {
    throw new Error('Choose a folder outside the original audio');
  }
  const inputFolders = { microphone: paths.audioMicrophone, meeting: paths.audioMeeting };
  const [microphone, meetingTrack] = await Promise.all(
    tracks.map((track) => loadAudioTimeline(inputFolders[track], signal)),
  );
  const timelines = { microphone: microphone!, meeting: meetingTrack! };
  const needed = tracks.filter((track) => request[track] || request.mixed);
  if (!needed.some((track) => timelines[track].chunks.length)) {
    throw new Error('No audio in selected tracks');
  }
  let endNs = meeting.durationMs * 1e6;
  for (const timeline of Object.values(timelines)) {
    endNs = Math.max(endNs, timeline.endNs);
    for (const span of [...timeline.gaps, ...timeline.chunks]) endNs = Math.max(endNs, span.endNs);
  }
  for (const gap of readSealedGaps(paths.audio, endNs)) {
    if (gap.track === 'both') {
      for (const track of tracks) timelines[track].gaps.push(gap);
    }
  }
  const length = frames(endNs);
  if (!Number.isSafeInteger(length) || length * 2 > 0xffffffff - 36) {
    throw new Error('Audio exceeds WAV file size');
  }
  const total =
    needed.reduce((sum, track) => sum + timelines[track].chunks.length, 0) +
    (request.mixed ? Math.ceil(length / mixBlock) : 0) +
    1;
  let complete = 0;
  const tick = () => progress(++complete / total);
  const id = randomUUID();
  const staged = (name: string) => join(destination, `.scribe-${id}-${name}.tmp`);
  const outputs = [...tracks, 'mixed' as const].filter((name) => request[name]);
  const names = outputs.map((name) => `${basename(meeting.folder)} - ${name}.wav`);
  const created: string[] = [];
  const temporary = [...needed, ...(request.mixed ? ['mixed'] : [])].map(staged);
  try {
    for (const name of names) {
      if (await exists(join(destination, name))) throw new Error('Export already exists');
    }
    for (const track of needed) {
      await writeTrack(
        staged(track),
        inputFolders[track],
        timelines[track],
        length,
        decode,
        signal,
        tick,
      );
    }
    if (request.mixed) await writeMix(staged('mixed'), needed.map(staged), length, signal, tick);
    signal.throwIfAborted();
    for (const [index, name] of names.entries()) {
      const target = join(destination, name);
      if (await exists(target)) throw new Error('Export already exists');
      await rename(staged(outputs[index]!), target);
      created.push(target);
      signal.throwIfAborted();
    }
    tick();
    return names;
  } catch (error) {
    await Promise.all(created.map((path) => rm(path, { force: true })));
    throw error;
  } finally {
    await Promise.all(temporary.map((path) => rm(path, { force: true })));
  }
}

interface AudioExportDependencies {
  getMeeting(meetingId: string): Promise<AudioExportMeeting>;
  pickFolder(): Promise<string | null>;
  decode: Decode;
  emitProgress(event: { exportId: string; fraction: number }): void;
  showItemInFolder(path: string): void;
}

export function createAudioExportHandlers(dependencies: AudioExportDependencies) {
  const running = new Map<string, AbortController>();
  const saved = new Map<string, string>();
  return {
    async exportAudio(request: AudioExportRequest): Promise<AudioExportResult> {
      if (
        !request ||
        typeof request.exportId !== 'string' ||
        !request.exportId ||
        typeof request.meetingId !== 'string' ||
        !request.meetingId ||
        request.format !== 'wav' ||
        tracks.some((track) => typeof request[track] !== 'boolean') ||
        typeof request.mixed !== 'boolean' ||
        (!request.microphone && !request.meeting && !request.mixed)
      ) {
        return { status: 'failed', message: 'Choose at least one audio file to save.' };
      }
      if (running.size > 0 || saved.has(request.exportId)) {
        return { status: 'failed', message: 'An audio export is already running.' };
      }
      const controller = new AbortController();
      const { signal } = controller;
      running.set(request.exportId, controller);
      try {
        const meeting = await dependencies.getMeeting(request.meetingId);
        if (!canExportAudio(meeting.status)) {
          return { status: 'failed', message: 'Wait for the recording and processing to finish.' };
        }
        signal.throwIfAborted();
        const folder = await dependencies.pickFolder();
        if (folder === null || signal.aborted) return { status: 'cancelled' };
        const current = await dependencies.getMeeting(request.meetingId);
        if (!canExportAudio(current.status)) {
          return { status: 'failed', message: 'Wait for the recording and processing to finish.' };
        }
        dependencies.emitProgress({ exportId: request.exportId, fraction: 0 });
        const fileNames = await saveAudioWav(
          current,
          folder,
          request,
          dependencies.decode,
          signal,
          (fraction) => dependencies.emitProgress({ exportId: request.exportId, fraction }),
        );
        saved.set(request.exportId, join(folder, fileNames[0]!));
        return { status: 'saved', fileNames };
      } catch (error) {
        if (signal.aborted) return { status: 'cancelled' };
        const detail = error instanceof Error ? error.message : '';
        const messages: Record<string, string> = {
          'Export already exists':
            'An audio file with this name already exists. Choose another folder.',
          'No audio in selected tracks': 'The selected tracks have no saved audio.',
          'Audio exceeds WAV file size': 'This recording is too long to save as a WAV file.',
          'Choose a folder outside the original audio':
            'Choose a folder outside the original audio.',
        };
        return {
          status: 'failed',
          message:
            messages[detail] ??
            'The audio could not be saved. Check the audio and try another folder.',
        };
      } finally {
        running.delete(request.exportId);
      }
    },
    async cancelAudioExport({ exportId }: { exportId: string }) {
      running.get(exportId)?.abort();
    },
    async revealAudioExport({ exportId }: { exportId: string }) {
      const path = saved.get(exportId);
      if (!path || !(await exists(path))) throw new Error('The saved audio could not be found.');
      dependencies.showItemInFolder(path);
    },
  };
}
