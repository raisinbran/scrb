import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Library } from '@scrb/storage';
import type { FinalSpeaker } from '@scrb/transcription';
import { APPROVED_EMBEDDING_SHA256 } from './profile-matching.ts';
import {
  createStoredVoiceEmbeddingRunner,
  rebuildMissingVoiceProfiles,
} from './voice-profile-rebuild.ts';
import { sealedTracks } from './final-pass.ts';

const MS = 1_000_000;
let root: string;
let library: Library;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'scrb-voice-rebuild-'));
  library = await Library.open({ root: join(root, 'library') });
});

afterEach(async () => {
  await library.close();
  rmSync(root, { recursive: true, force: true });
});

async function readyMeeting(title: string, buildVoiceProfiles = false): Promise<string> {
  const { id } = await library.createMeeting({ title, status: 'ready', buildVoiceProfiles });
  const { audioMeeting } = library.meetingPaths(id);
  mkdirSync(audioMeeting, { recursive: true });
  writeFileSync(join(audioMeeting, '000001.opus'), 'invented fixture audio');
  writeFileSync(
    join(audioMeeting, 'chunks.json'),
    JSON.stringify({
      chunks: [{ file: '000001.opus', startNs: 0, endNs: 8_000 * MS }],
      gaps: [],
    }),
  );
  await library.applyFinalPass(id, {
    segments: [
      {
        id: 'invented-segment',
        speakerId: 'speaker-1',
        track: 'meeting',
        pass: 'final',
        words: [
          { id: 'invented-word-1', text: 'invented', startMs: 0, endMs: 1000 },
          { id: 'invented-word-2', text: 'fixture', startMs: 1100, endMs: 2400 },
        ],
      },
      {
        id: 'invented-segment-2',
        speakerId: 'speaker-1',
        track: 'meeting',
        pass: 'final',
        words: [
          { id: 'invented-word-3', text: 'second', startMs: 4000, endMs: 5000 },
          { id: 'invented-word-4', text: 'span', startMs: 5100, endMs: 7000 },
        ],
      },
    ],
    speakers: [
      {
        id: 'speaker-1',
        label: 'Speaker 1',
        name: null,
        profileId: null,
        userNamed: false,
        mergedInto: null,
      },
    ],
  });
  return id;
}

function computedSpeaker(): FinalSpeaker[] {
  return [
    {
      id: 'speaker-1',
      label: 'Speaker 1',
      speechMs: 2300,
      embedding: [1, 0],
      embeddingSegments: 1,
    },
  ];
}

const approved = async () => APPROVED_EMBEDDING_SHA256;
const enabled = () => true;

describe('rebuild missing voice profiles', () => {
  it('writes once from the stored transcript and leaves that transcript unchanged', async () => {
    const id = await readyMeeting('Invented meeting');
    const before = JSON.stringify(await library.readTranscript(id));
    const embed = vi.fn(
      async ({
        transcript,
      }: {
        transcript: Awaited<ReturnType<typeof library.readTranscript>>;
      }) => {
        expect(transcript.segments[0]?.speakerId).toBe('speaker-1');
        return computedSpeaker();
      },
    );

    const first = await rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, {
      fingerprint: approved,
      enabled,
    });
    const voicesBefore = JSON.stringify(await library.readVoices(id));
    const second = await rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, {
      fingerprint: approved,
      enabled,
    });

    expect(first).toMatchObject({ rebuilt: 1, noUsableSpans: 0, failed: 0 });
    expect(second).toMatchObject({ rebuilt: 0, skippedExisting: 1, failed: 0 });
    expect(second.outcomes).toEqual([{ meetingId: id, status: 'skippedExisting' }]);
    expect(embed).toHaveBeenCalledOnce();
    expect(await library.readVoices(id)).not.toBeNull();
    expect(JSON.stringify(await library.readVoices(id))).toBe(voicesBefore);
    expect(JSON.stringify(await library.readTranscript(id))).toBe(before);
    expect((await library.getMeeting(id)).buildVoiceProfiles).toBe(true);
  });

  it('counts deleted audio as skipped and preserves the meeting', async () => {
    const id = await readyMeeting('Deleted audio');
    await library.deleteAudio(id);
    const embed = vi.fn(async () => computedSpeaker());

    const result = await rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, {
      fingerprint: approved,
      enabled,
    });

    expect(result).toMatchObject({ rebuilt: 0, skippedMissingAudio: 1, failed: 0 });
    expect(embed).not.toHaveBeenCalled();
    expect((await library.getMeeting(id)).buildVoiceProfiles).toBe(false);
    expect(await library.readVoices(id)).toBeNull();
  });

  it('resumes an interrupted meeting on a later invocation', async () => {
    const id = await readyMeeting('Interrupted meeting');
    let interruptOnce = true;
    const embed = vi.fn(async () => {
      if (interruptOnce) {
        interruptOnce = false;
        throw new Error('interrupted fixture run');
      }
      return computedSpeaker();
    });

    const firstAttempt = await rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, {
      fingerprint: approved,
      enabled,
    });
    expect(firstAttempt.outcomes).toEqual([{ meetingId: id, status: 'failed' }]);
    expect((await library.getMeeting(id)).buildVoiceProfiles).toBe(false);
    expect(await library.readVoices(id)).toBeNull();

    const resumed = await rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, {
      fingerprint: approved,
      enabled,
    });

    expect(resumed.rebuilt).toBe(1);
    expect(embed).toHaveBeenCalledTimes(2);
    expect(await library.readVoices(id)).not.toBeNull();
  });

  it('does not commit when audio is deleted while embedding is paused', async () => {
    const id = await readyMeeting('Deleted during rebuild');
    let entered!: () => void;
    let resume!: () => void;
    const started = new Promise<void>((resolve) => (entered = resolve));
    const paused = new Promise<void>((resolve) => (resume = resolve));
    const embed = vi.fn(async () => {
      entered();
      await paused;
      return computedSpeaker();
    });
    const rebuilding = rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, {
      fingerprint: approved,
      enabled,
    });
    await started;

    await library.deleteAudio(id);
    resume();
    const result = await rebuilding;

    expect(result.outcomes).toEqual([{ meetingId: id, status: 'skippedMissingAudio' }]);
    expect(await library.readVoices(id)).toBeNull();
    expect((await library.getMeeting(id)).buildVoiceProfiles).toBe(false);
  });

  it('does not commit when an audio file is replaced at the same path', async () => {
    const id = await readyMeeting('Audio replaced during rebuild');
    let entered!: () => void;
    let resume!: () => void;
    const started = new Promise<void>((resolve) => (entered = resolve));
    const paused = new Promise<void>((resolve) => (resume = resolve));
    const embed = vi.fn(async () => {
      entered();
      await paused;
      return computedSpeaker();
    });
    const rebuilding = rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, {
      fingerprint: approved,
      enabled,
    });
    await started;
    const audio = join(library.meetingPaths(id).audioMeeting, '000001.opus');
    writeFileSync(audio, 'replacement fixture audio');
    resume();

    const result = await rebuilding;

    expect(result.outcomes).toEqual([{ meetingId: id, status: 'failed' }]);
    expect(await library.readVoices(id)).toBeNull();
    expect((await library.getMeeting(id)).buildVoiceProfiles).toBe(false);
  });

  it('rejects an embedding when a reprocess replaces the transcript while paused', async () => {
    const id = await readyMeeting('Reprocessed during rebuild');
    let entered!: () => void;
    let resume!: () => void;
    const started = new Promise<void>((resolve) => (entered = resolve));
    const paused = new Promise<void>((resolve) => (resume = resolve));
    const embed = vi.fn(async () => {
      entered();
      await paused;
      return computedSpeaker();
    });
    const rebuilding = rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, {
      fingerprint: approved,
      enabled,
    });
    await started;
    const before = await library.readTranscript(id);
    await library.applyFinalPass(id, {
      segments: [
        {
          id: 'replacement-segment',
          speakerId: 'speaker-2',
          track: 'meeting',
          pass: 'final',
          words: [{ id: 'replacement-word', text: 'replacement', startMs: 4000, endMs: 5000 }],
        },
      ],
      speakers: [
        {
          id: 'speaker-2',
          label: 'Speaker 2',
          name: null,
          profileId: null,
          userNamed: false,
          mergedInto: null,
        },
      ],
    });
    expect((await library.readTranscript(id)).revision).toBeGreaterThan(before.revision);
    resume();

    const result = await rebuilding;

    expect(result.outcomes).toEqual([{ meetingId: id, status: 'failed' }]);
    expect(await library.readVoices(id)).toBeNull();
    expect((await library.getMeeting(id)).buildVoiceProfiles).toBe(false);
  });

  it('rejects an embedding when a speaker edit changes the transcript while paused', async () => {
    const id = await readyMeeting('Speaker edit during rebuild');
    let entered!: () => void;
    let resume!: () => void;
    const started = new Promise<void>((resolve) => (entered = resolve));
    const paused = new Promise<void>((resolve) => (resume = resolve));
    const embed = vi.fn(async () => {
      entered();
      await paused;
      return computedSpeaker();
    });
    const rebuilding = rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, {
      fingerprint: approved,
      enabled,
    });
    await started;
    await library.renameSpeaker(id, 'speaker-1', 'Invented speaker');
    resume();

    const result = await rebuilding;

    expect(result.outcomes).toEqual([{ meetingId: id, status: 'failed' }]);
    expect(await library.readVoices(id)).toBeNull();
    expect((await library.getMeeting(id)).buildVoiceProfiles).toBe(false);
  });

  it('allows only one concurrent rebuild for the same meeting', async () => {
    const id = await readyMeeting('Concurrent rebuild');
    let entered!: () => void;
    let resume!: () => void;
    const started = new Promise<void>((resolve) => (entered = resolve));
    const paused = new Promise<void>((resolve) => (resume = resolve));
    const embed = vi.fn(async () => {
      entered();
      await paused;
      return computedSpeaker();
    });
    const first = rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, {
      fingerprint: approved,
      enabled,
    });
    await started;
    const second = await rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, {
      fingerprint: approved,
      enabled,
    });
    resume();
    const firstResult = await first;

    expect(second.outcomes).toEqual([{ meetingId: id, status: 'skippedRunning' }]);
    expect(firstResult.rebuilt).toBe(1);
    expect(embed).toHaveBeenCalledOnce();
  });

  it('rechecks the setting at commit and never switches a failed meeting on', async () => {
    const id = await readyMeeting('Setting changed during rebuild');
    let allowed = true;
    let entered!: () => void;
    let resume!: () => void;
    const started = new Promise<void>((resolve) => (entered = resolve));
    const paused = new Promise<void>((resolve) => (resume = resolve));
    const embed = vi.fn(async () => {
      entered();
      await paused;
      return computedSpeaker();
    });
    const rebuilding = rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, {
      fingerprint: approved,
      enabled: () => allowed,
    });
    await started;
    allowed = false;
    resume();
    const result = await rebuilding;

    expect(result.outcomes).toEqual([{ meetingId: id, status: 'skippedDisabled' }]);
    expect((await library.getMeeting(id)).buildVoiceProfiles).toBe(false);
    expect(await library.readVoices(id)).toBeNull();
  });

  it('cancels while fingerprinting and does not start embedding', async () => {
    const id = await readyMeeting('Cancelled fingerprint');
    const controller = new AbortController();
    let entered!: () => void;
    const started = new Promise<void>((resolve) => (entered = resolve));
    const fingerprint = vi.fn(
      async (_path: string, _signal?: AbortSignal) => new Promise<string>(() => entered()),
    );
    const embed = vi.fn(async () => computedSpeaker());
    const rebuilding = rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, {
      fingerprint,
      enabled,
      signal: controller.signal,
    });
    await started;
    controller.abort(new Error('fixture cancellation'));

    await expect(rebuilding).rejects.toThrow('fixture cancellation');
    expect(embed).not.toHaveBeenCalled();
    expect((await library.getMeeting(id)).buildVoiceProfiles).toBe(false);
    expect(await library.readVoices(id)).toBeNull();
  });

  it('cancels a paused embedding runner without committing', async () => {
    const id = await readyMeeting('Cancelled embedding');
    const controller = new AbortController();
    let entered!: () => void;
    let resume!: () => void;
    const started = new Promise<void>((resolve) => (entered = resolve));
    const paused = new Promise<void>((resolve) => (resume = resolve));
    const embed = vi.fn(async () => {
      entered();
      await paused;
      return computedSpeaker();
    });
    const rebuilding = rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, {
      fingerprint: approved,
      enabled,
      signal: controller.signal,
    });
    await started;
    controller.abort(new Error('fixture cancellation during embedding'));

    await expect(rebuilding).rejects.toThrow('fixture cancellation during embedding');
    expect((await library.getMeeting(id)).buildVoiceProfiles).toBe(false);
    expect(await library.readVoices(id)).toBeNull();
    resume();
  });

  it('records and skips a no-usable-spans result until its source changes', async () => {
    const id = await readyMeeting('No usable spans');
    const embed = vi.fn(async () => [
      { id: 'speaker-1', label: 'Speaker 1', speechMs: 0, embeddingSegments: 0 },
    ]);
    const first = await rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, {
      fingerprint: approved,
      enabled,
    });
    const second = await rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, {
      fingerprint: approved,
      enabled,
    });

    expect(first.outcomes).toEqual([{ meetingId: id, status: 'noUsableSpans' }]);
    expect(second.outcomes).toEqual([{ meetingId: id, status: 'noUsableSpans' }]);
    expect(embed).toHaveBeenCalledOnce();
    expect(await library.readVoices(id)).toBeNull();
  });

  it('uses stored final spans and weighted embedding aggregation with invented audio', async () => {
    const id = await readyMeeting('Invented embedding path');
    const transcript = await library.readTranscript(id);
    const tracks = sealedTracks(library.meetingPaths(id).audio);
    const workDir = join(root, 'embedding-fixture');
    mkdirSync(workDir);
    const runner = createStoredVoiceEmbeddingRunner({} as never, {} as never, {
      assemble: async (_tools, chunks, destination, signal) => {
        signal?.throwIfAborted();
        expect(chunks).toHaveLength(1);
        await writeFile(destination, 'invented assembled audio');
      },
      embedSpans: async (wavPath, spans, signal) => {
        signal.throwIfAborted();
        expect(String(await readFile(wavPath))).toBe('invented assembled audio');
        expect(spans).toEqual([
          { start: 4, end: 7 },
          { start: 0, end: 2.4 },
        ]);
        return [
          [1, 0],
          [0, 1],
        ];
      },
    });
    const speakers = await runner({
      meetingId: id,
      transcript,
      tracks,
      workDir,
      signal: new AbortController().signal,
    });

    expect(speakers[0]).toMatchObject({ embeddingSegments: 2 });
    expect(speakers[0]?.embedding?.[0]).toBeCloseTo(3 / Math.hypot(3, 2.4));
    expect(speakers[0]?.embedding?.[1]).toBeCloseTo(2.4 / Math.hypot(3, 2.4));
  });
});
