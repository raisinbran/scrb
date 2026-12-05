import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Library } from '@scrb/storage';
import { toolsIn, type FinalSpeaker } from '@scrb/transcription';
import { APPROVED_EMBEDDING_SHA256, APPROVED_PROFILE_MODEL } from './profile-matching.ts';
import { createSettingsHandlers } from './settings.ts';
import {
  createStoredVoiceEmbeddingRunner,
  rebuildMissingVoiceProfiles,
  type VoiceProfileEmbeddingRunner,
} from './voice-profile-rebuild.ts';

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

async function restartLibrary(): Promise<void> {
  await library.close();
  library = await Library.open({ root: join(root, 'library') });
}

async function readyMeeting(title: string, buildVoiceProfiles = false): Promise<string> {
  const { id } = await library.createMeeting({ title, status: 'ready', buildVoiceProfiles });
  const { audioMeeting } = library.meetingPaths(id);
  mkdirSync(audioMeeting, { recursive: true });
  writeFileSync(join(audioMeeting, '000001.opus'), 'invented fixture audio');
  writeFileSync(
    join(audioMeeting, 'chunks.json'),
    JSON.stringify({
      chunks: [{ file: '000001.opus', startNs: 0, endNs: 3_000 * MS }],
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
    });
    const voicesBefore = JSON.stringify(await library.readVoices(id));
    const second = await rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, {
      fingerprint: approved,
    });

    expect(first).toMatchObject({ rebuilt: 1, skippedExisting: 0, skippedMissingAudio: 0 });
    expect(second).toMatchObject({ rebuilt: 0, skippedExisting: 1, skippedMissingAudio: 0 });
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
    });

    expect(result).toMatchObject({ rebuilt: 0, skippedExisting: 0, skippedMissingAudio: 1 });
    expect(embed).not.toHaveBeenCalled();
    expect((await library.getMeeting(id)).buildVoiceProfiles).toBe(false);
    expect(await library.readVoices(id)).toBeNull();
  });

  it('resumes an interrupted meeting on a later invocation', async () => {
    const id = await readyMeeting('Interrupted meeting');
    let interrupted = true;
    const embed = vi.fn(async () => {
      if (interrupted) {
        interrupted = false;
        throw new Error('interrupted fixture run');
      }
      return computedSpeaker();
    });

    const failed = await rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, {
      fingerprint: approved,
    });
    expect(failed.failed).toBe(1);
    expect((await library.getMeeting(id)).buildVoiceProfiles).toBe(false);
    expect(await library.readVoices(id)).toBeNull();

    const resumed = await rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, {
      fingerprint: approved,
    });

    expect(resumed.rebuilt).toBe(1);
    expect(embed).toHaveBeenCalledTimes(2);
    expect(await library.readVoices(id)).not.toBeNull();
  });
});

function pausedRunner() {
  let started!: () => void;
  let release!: () => void;
  const entered = new Promise<void>((resolve) => {
    started = resolve;
  });
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  const embed = vi.fn(async () => {
    started();
    await wait;
    return computedSpeaker();
  });
  return { entered, release, embed };
}

describe('rebuild persistence guards', () => {
  it.each(['delete', 'reprocess', 'speaker edit', 'replace audio', 'disable setting'])(
    'discards a paused rebuild after %s',
    async (change) => {
      const id = await readyMeeting('Invented race');
      const { entered, release, embed } = pausedRunner();
      const pending = rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, {
        fingerprint: approved,
      });
      await entered;
      try {
        switch (change) {
          case 'delete':
            await library.deleteAudio(id);
            break;
          case 'reprocess': {
            const before = await library.readTranscript(id);
            await library.applyFinalPass(id, {
              speakers: before.speakers,
              segments: before.segments.map((s) => ({ ...s, id: 'replacement-segment' })),
            });
            break;
          }
          case 'speaker edit':
            await library.renameSpeaker(id, 'speaker-1', 'Invented name');
            break;
          case 'replace audio':
            writeFileSync(
              join(library.meetingPaths(id).audioMeeting, '000001.opus'),
              'replacement',
            );
            break;
          case 'disable setting':
            createSettingsHandlers(library.settings, library.paths.root).updateSettings({
              voiceProfiles: false,
            });
            break;
        }
      } finally {
        release();
      }
      expect(await pending).toMatchObject({ rebuilt: 0, skippedChanged: 1 });
      expect((await library.getMeeting(id)).buildVoiceProfiles).toBe(false);
      expect(await library.readVoices(id)).toBeNull();
      expect(library.voiceProfiles.meetingContributions(id)).toHaveLength(0);
    },
  );

  it('prevents concurrent rebuilds', async () => {
    const id = await readyMeeting('Invented concurrent');
    const { entered, release, embed } = pausedRunner();
    const pending = rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, {
      fingerprint: approved,
    });
    await entered;
    try {
      await expect(
        rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, { fingerprint: approved }),
      ).rejects.toThrow('already running');
    } finally {
      release();
    }
    expect((await pending).rebuilt).toBe(1);
    expect(embed).toHaveBeenCalledOnce();
    expect(await library.readVoices(id)).not.toBeNull();
  });

  it('discards a cancelled embedding without enabling the meeting', async () => {
    const id = await readyMeeting('Invented cancellation');
    const { entered, release, embed } = pausedRunner();
    const controller = new AbortController();
    const pending = rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, {
      fingerprint: approved,
      signal: controller.signal,
    });
    await entered;
    const cancelled = expect(pending).rejects.toThrow('cancel fixture');
    controller.abort(new Error('cancel fixture'));
    release();
    await cancelled;
    expect((await library.getMeeting(id)).buildVoiceProfiles).toBe(false);
    expect(await library.readVoices(id)).toBeNull();
  });

  it('passes cancellation through fingerprinting and releases the rebuild guard', async () => {
    const id = await readyMeeting('Invented fingerprint');
    const controller = new AbortController();
    const embed = vi.fn(async () => computedSpeaker());
    let started!: () => void;
    const entered = new Promise<void>((resolve) => {
      started = resolve;
    });
    const fingerprint = (_path: string, signal?: AbortSignal) =>
      new Promise<string>((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
        started();
      });
    const pending = rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, {
      fingerprint,
      signal: controller.signal,
    });
    await entered;
    const cancelled = expect(pending).rejects.toThrow('fingerprint cancelled');
    controller.abort(new Error('fingerprint cancelled'));
    await cancelled;
    expect(embed).not.toHaveBeenCalled();
    expect((await library.getMeeting(id)).buildVoiceProfiles).toBe(false);
    expect(await library.readVoices(id)).toBeNull();
    expect(
      (
        await rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, {
          fingerprint: approved,
        })
      ).rebuilt,
    ).toBe(1);
  });

  it('does not treat empty embeddings as a completed rebuild', async () => {
    const id = await readyMeeting('Invented empty vector');
    await library.saveVoices(id, { modelId: APPROVED_PROFILE_MODEL, speakers: [] });
    const embed = vi.fn(async () => []);
    const failed = await rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, {
      fingerprint: approved,
    });
    expect(failed).toMatchObject({ failed: 1, rebuilt: 0, skippedExisting: 0 });
    expect((await library.getMeeting(id)).buildVoiceProfiles).toBe(false);
    const retried = await rebuildMissingVoiceProfiles(
      library,
      '/approved.onnx',
      async () => computedSpeaker(),
      { fingerprint: approved },
    );
    expect(retried.rebuilt).toBe(1);
  });

  it('records a genuine no-span result and skips it for the same revision', async () => {
    const id = await readyMeeting('Invented no spans');
    const before = await library.readTranscript(id);
    const after = await library.saveTranscript(id, { ...before, segments: [] }, before.revision);
    const embed = vi.fn(async () => computedSpeaker());
    const first = await rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, {
      fingerprint: approved,
    });
    expect(first).toMatchObject({ noUsableSpans: 1, rebuilt: 0 });
    expect(await library.readVoices(id)).toMatchObject({
      speakers: [],
      rebuildNoSpansRevision: after.revision,
    });
    expect((await library.getMeeting(id)).buildVoiceProfiles).toBe(false);
    const second = await rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, {
      fingerprint: approved,
    });
    expect(second.skippedExisting).toBe(1);
    expect(embed).not.toHaveBeenCalled();
  });

  it('reports a missing meeting track without marking the meeting complete', async () => {
    const id = await readyMeeting('Invented mic only');
    const { audioMeeting, audioMicrophone } = library.meetingPaths(id);
    mkdirSync(audioMicrophone, { recursive: true });
    writeFileSync(join(audioMicrophone, '000001.opus'), 'invented microphone fixture');
    writeFileSync(
      join(audioMicrophone, 'chunks.json'),
      JSON.stringify({
        chunks: [{ file: '000001.opus', startNs: 0, endNs: 3_000 * MS }],
        gaps: [],
      }),
    );
    rmSync(audioMeeting, { recursive: true, force: true });
    const embed = vi.fn(async () => computedSpeaker());
    const result = await rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, {
      fingerprint: approved,
    });
    expect(result).toMatchObject({ noMeetingTrack: 1, rebuilt: 0 });
    expect(embed).not.toHaveBeenCalled();
    expect(await library.readVoices(id)).toBeNull();
    expect((await library.getMeeting(id)).buildVoiceProfiles).toBe(false);
  });

  it('reports corrupt and incompatible data separately from success', async () => {
    const id = await readyMeeting('Invented corrupt');
    const embed = vi.fn(async () => computedSpeaker());
    await library.saveVoices(id, { modelId: 'other-model', speakers: [] });
    expect(
      (
        await rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, {
          fingerprint: approved,
        })
      ).incompatible,
    ).toBe(1);
    writeFileSync(library.meetingPaths(id).voices, 'broken JSON');
    expect(
      (
        await rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, {
          fingerprint: approved,
        })
      ).incompatible,
    ).toBe(1);
    expect(embed).not.toHaveBeenCalled();
    expect((await library.getMeeting(id)).buildVoiceProfiles).toBe(false);
  });

  it('rolls back the file and opt-in when contribution reconciliation fails', async () => {
    const id = await readyMeeting('Invented contribution');
    const profile = library.voiceProfiles.create({
      name: 'Invented speaker',
      modelId: APPROVED_PROFILE_MODEL,
      embedding: Float32Array.from([1, 0]),
      sampleCount: 1,
    });
    const before = await library.readTranscript(id);
    await library.saveTranscript(
      id,
      {
        ...before,
        speakers: before.speakers.map((s) => ({
          ...s,
          name: profile.name,
          userNamed: true,
          profileId: profile.id,
        })),
      },
      before.revision,
    );
    const fail = vi.spyOn(library.voiceProfiles, 'setContribution').mockImplementationOnce(() => {
      throw new Error('invented contribution failure');
    });
    const embed = async () => computedSpeaker();
    const first = await rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, {
      fingerprint: approved,
    });
    expect(first.failed).toBe(1);
    expect(await library.readVoices(id)).toBeNull();
    expect((await library.getMeeting(id)).buildVoiceProfiles).toBe(false);
    expect(library.voiceProfiles.meetingContributions(id)).toHaveLength(0);
    fail.mockRestore();
    const second = await rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, {
      fingerprint: approved,
    });
    expect(second.rebuilt).toBe(1);
    expect(library.voiceProfiles.meetingContributions(id)).toHaveLength(1);
  });

  it('selects and weights stored final meeting spans with an injected embedder', async () => {
    const id = await readyMeeting('Invented spans');
    const before = await library.readTranscript(id);
    const first = before.segments[0]!;
    const { audioMeeting } = library.meetingPaths(id);
    writeFileSync(
      join(audioMeeting, 'chunks.json'),
      JSON.stringify({
        chunks: [{ file: '000001.opus', startNs: 0, endNs: 6_000 * MS }],
        gaps: [],
      }),
    );
    await library.saveTranscript(
      id,
      {
        ...before,
        segments: [
          first,
          {
            ...first,
            id: 'second-span',
            words: [{ id: 'second-word', text: 'fixture', startMs: 3000, endMs: 5000 }],
          },
          {
            ...first,
            id: 'short-span',
            words: [{ id: 'short-word', text: 'fixture', startMs: 5100, endMs: 5500 }],
          },
        ],
      },
      before.revision,
    );
    const decode: Parameters<typeof createStoredVoiceEmbeddingRunner>[2] = async (
      _tools,
      chunks,
      wavPath,
    ) => {
      expect(readFileSync(chunks[0]!.path, 'utf8')).toBe('invented fixture audio');
      writeFileSync(wavPath, Buffer.alloc(44));
    };
    const embed = vi.fn(async (_path: string, spans: { start: number; end: number }[]) => {
      expect(spans).toEqual([
        { start: 0, end: 2.4 },
        { start: 3, end: 5 },
      ]);
      return [
        [1, 0],
        [0, 1],
      ];
    });
    const runner = createStoredVoiceEmbeddingRunner(
      toolsIn(root),
      { speechFinal: '', speechLive: '', vad: '', segmentation: '', embedding: '' },
      decode,
      embed,
    );
    const result = await rebuildMissingVoiceProfiles(library, '/approved.onnx', runner, {
      fingerprint: approved,
    });
    expect(result.rebuilt).toBe(1);
    expect(embed).toHaveBeenCalledOnce();
    const voice = (await library.readVoices(id))?.speakers[0];
    expect(voice?.segments).toBe(2);
    expect(voice?.embedding[0]).toBeCloseTo(2.4 / Math.hypot(2.4, 2));
    expect(voice?.embedding[1]).toBeCloseTo(2 / Math.hypot(2.4, 2));
  });
});

function twoSpeakerTranscript(
  before: Awaited<ReturnType<Library['readTranscript']>>,
): Awaited<ReturnType<Library['readTranscript']>> {
  const first = before.segments[0]!;
  const speaker = before.speakers[0]!;
  return {
    ...before,
    speakers: [speaker, { ...speaker, id: 'speaker-2', label: 'Speaker 2' }],
    segments: [
      first,
      {
        ...first,
        id: 'speaker-2-segment',
        speakerId: 'speaker-2',
        words: [
          { id: 'invented-word-3', text: 'second', startMs: 3000, endMs: 4400 },
          { id: 'invented-word-4', text: 'voice', startMs: 4500, endMs: 5000 },
        ],
      },
    ],
  };
}

function entry(id: string, embedding: number[]): FinalSpeaker {
  return { id, label: id, speechMs: 1000, embedding, embeddingSegments: 1 };
}

function stagedFile(speakerId: string, extra: Record<string, unknown>): string {
  return JSON.stringify({
    schemaVersion: 1,
    modelId: APPROVED_PROFILE_MODEL,
    speakers: [
      {
        speakerId,
        embedding: Buffer.from(Float32Array.from([1, 0]).buffer).toString('base64'),
        segments: 1,
      },
    ],
    ...extra,
  });
}

const rebuild = (embed: VoiceProfileEmbeddingRunner) =>
  rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, { fingerprint: approved });

async function twoSpeakerMeeting(title: string): Promise<string> {
  const id = await readyMeeting(title);
  const { audioMeeting } = library.meetingPaths(id);
  writeFileSync(
    join(audioMeeting, 'chunks.json'),
    JSON.stringify({ chunks: [{ file: '000001.opus', startNs: 0, endNs: 6_000 * MS }], gaps: [] }),
  );
  const before = await library.readTranscript(id);
  await library.saveTranscript(id, twoSpeakerTranscript(before), before.revision);
  return id;
}

describe('partial rebuilds retry only the missing speakers', () => {
  it('keeps the first speaker, counts the meeting partial, then fills the second', async () => {
    const id = await twoSpeakerMeeting('Invented two speakers');
    const first = await rebuild(async () => [entry('speaker-1', [1, 0])]);
    expect(first).toMatchObject({ partial: 1, rebuilt: 0, failed: 0 });
    expect((await library.readVoices(id))?.speakers.map((v) => v.speakerId)).toEqual(['speaker-1']);

    const second = await rebuild(async ({ transcript }) => {
      expect(transcript.speakers.map((speaker) => speaker.id)).toEqual(['speaker-2']);
      expect(transcript.segments.every((segment) => segment.speakerId === 'speaker-2')).toBe(true);
      return [entry('speaker-1', [0, 1]), entry('speaker-2', [0, 1])];
    });
    expect(second).toMatchObject({ rebuilt: 1, partial: 0 });
    const voices = await library.readVoices(id);
    expect(voices?.speakers.map((v) => [v.speakerId, [...v.embedding]])).toEqual([
      ['speaker-1', [1, 0]],
      ['speaker-2', [0, 1]],
    ]);

    const third = await rebuild(async () => {
      throw new Error('must not run');
    });
    expect(third).toMatchObject({ skippedExisting: 1, rebuilt: 0 });
  });

  it('stays partial when the retry still fails, without losing the stored speaker', async () => {
    const id = await twoSpeakerMeeting('Invented stuck speaker');
    await rebuild(async () => [entry('speaker-1', [1, 0])]);
    const again = await rebuild(async () => []);
    expect(again).toMatchObject({ partial: 1, rebuilt: 0 });
    expect((await library.readVoices(id))?.speakers).toHaveLength(1);
  });
});

describe('interrupted evidence updates', () => {
  async function named(id: string) {
    const profile = library.voiceProfiles.create({
      name: 'Invented speaker',
      modelId: APPROVED_PROFILE_MODEL,
      embedding: Float32Array.from([1, 0]),
      sampleCount: 1,
    });
    const before = await library.readTranscript(id);
    await library.saveTranscript(
      id,
      {
        ...before,
        speakers: before.speakers.map((s) => ({
          ...s,
          name: profile.name,
          userNamed: true,
          profileId: profile.id,
        })),
      },
      before.revision,
    );
    return profile;
  }

  it('discards a file staged before a stop, and an opted-out meeting never reconciles it', async () => {
    const id = await readyMeeting('Invented stop after file');
    const voices = library.meetingPaths(id).voices;
    writeFileSync(`${voices}.pending`, stagedFile('speaker-1', { wasEnabled: false }));
    expect(await library.readVoices(id)).toBeNull();
    const result = await rebuild(async () => []);
    expect(result.failed).toBe(1);
    expect(existsSync(`${voices}.pending`)).toBe(false);
    expect(await library.readVoices(id)).toBeNull();
    expect((await library.getMeeting(id)).buildVoiceProfiles).toBe(false);
    expect(library.voiceProfiles.meetingContributions(id)).toHaveLength(0);
  });

  it.each(['file', 'metadata', 'contribution'] as const)(
    'recovers a restart after the %s persistence step',
    async (step) => {
      const id = await readyMeeting(`Invented stop after ${step}`);
      const profile = await named(id);
      writeFileSync(
        `${library.meetingPaths(id).voices}.pending`,
        stagedFile('speaker-1', { wasEnabled: false }),
      );
      if (step !== 'file') await library.updateMeeting(id, { buildVoiceProfiles: true });
      if (step === 'contribution') {
        library.voiceProfiles.setContribution({
          profileId: profile.id,
          meetingId: id,
          modelId: APPROVED_PROFILE_MODEL,
          embedding: Float32Array.from([0, 1]),
          sampleCount: 2,
        });
      }

      await restartLibrary();
      expect((await library.getMeeting(id)).buildVoiceProfiles).toBe(false);
      expect(library.voiceProfiles.meetingContributions(id)).toHaveLength(0);
      expect(await library.readVoices(id)).toBeNull();
      expect(existsSync(`${library.meetingPaths(id).voices}.pending`)).toBe(false);
    },
  );

  it('does not restore staged evidence after audio deletion and restart', async () => {
    const id = await withEvidence();
    const voices = library.meetingPaths(id).voices;
    writeFileSync(
      `${voices}.invalidated`,
      stagedFile('speaker-1', {
        invalidatedRevision: (await library.readTranscript(id)).revision,
      }),
    );
    rmSync(voices);
    writeFileSync(`${voices}.pending`, stagedFile('speaker-1', { wasEnabled: false }));
    expect((await library.deleteAudio(id)).ok).toBe(true);
    expect(existsSync(`${voices}.pending`)).toBe(false);
    expect(existsSync(`${voices}.invalidated`)).toBe(false);
    await restartLibrary();
    expect((await library.getMeeting(id)).audioDeletedAt).not.toBeNull();
    expect(await library.readVoices(id)).toBeNull();
    expect(library.voiceProfiles.meetingContributions(id)).toHaveLength(0);
  });

  it('keeps old evidence when a rebuild is cancelled between staging and commit', async () => {
    const id = await twoSpeakerMeeting('Invented cancelled merge');
    await rebuild(async () => [entry('speaker-1', [1, 0])]);
    const controller = new AbortController();
    const run = rebuildMissingVoiceProfiles(
      library,
      '/approved.onnx',
      async () => [entry('speaker-1', [1, 0]), entry('speaker-2', [0, 1])],
      { fingerprint: approved, signal: controller.signal },
    );
    controller.abort();
    await expect(run).rejects.toThrow();
    expect((await library.readVoices(id))?.speakers.map((v) => v.speakerId)).toEqual(['speaker-1']);
    expect(existsSync(`${library.meetingPaths(id).voices}.pending`)).toBe(false);
  });

  async function withEvidence() {
    const id = await readyMeeting('Invented evidence');
    await named(id);
    expect((await rebuild(async () => computedSpeaker())).rebuilt).toBe(1);
    expect(library.voiceProfiles.meetingContributions(id)).toHaveLength(1);
    return id;
  }
  const replace = (id: string, onStep: (step: string) => void) =>
    (
      library as unknown as {
        changeTranscript: (id: string, change: unknown, options: unknown) => Promise<unknown>;
      }
    ).changeTranscript(id, (current: { segments: unknown[] }) => ({ ...current, segments: [] }), {
      userEdit: false,
      finalVoices: { incoming: {}, voices: null },
      write: { onStep },
    });

  it('restores old evidence when the replacement transcript provably was not saved', async () => {
    const id = await withEvidence();
    const revision = (await library.readTranscript(id)).revision;
    await expect(
      replace(id, (step) => {
        if (step === 'temp-created') throw new Error('invented disk failure');
      }),
    ).rejects.toThrow('invented disk failure');
    await restartLibrary();
    expect((await library.readTranscript(id)).revision).toBe(revision);
    expect(await library.readVoices(id)).not.toBeNull();
    expect(library.voiceProfiles.meetingContributions(id)).toHaveLength(1);
    expect(existsSync(`${library.meetingPaths(id).voices}.invalidated`)).toBe(false);
  });

  it('fails closed when the failure comes after the transcript rename', async () => {
    const id = await withEvidence();
    await expect(
      replace(id, (step) => {
        if (step === 'renamed') throw new Error('invented late failure');
      }),
    ).rejects.toThrow('invented late failure');
    await restartLibrary();
    expect(await library.readVoices(id)).toBeNull();
    expect(library.voiceProfiles.meetingContributions(id)).toHaveLength(0);
    expect(existsSync(`${library.meetingPaths(id).voices}.invalidated`)).toBe(false);
  });

  it('settles a stop after evidence was set aside, by transcript revision', async () => {
    const id = await withEvidence();
    const voices = library.meetingPaths(id).voices;
    const revision = (await library.readTranscript(id)).revision;
    // Stop before the replacement was saved: evidence returns.
    writeFileSync(
      `${voices}.invalidated`,
      stagedFile('speaker-1', { invalidatedRevision: revision }),
    );
    rmSync(voices);
    await restartLibrary();
    expect(await library.readVoices(id)).not.toBeNull();
    expect(library.voiceProfiles.meetingContributions(id)).toHaveLength(1);
    // Stop after the replacement was saved: old evidence never attaches to the new transcript.
    writeFileSync(
      `${voices}.invalidated`,
      stagedFile('speaker-1', { invalidatedRevision: revision - 1 }),
    );
    rmSync(voices);
    await restartLibrary();
    expect(await library.readVoices(id)).toBeNull();
    expect(library.voiceProfiles.meetingContributions(id)).toHaveLength(0);
  });

  it('writes the contribution rows for fresh evidence with changed speaker ids and order', async () => {
    const id = await readyMeeting('Invented fresh evidence');
    const before = await library.readTranscript(id);
    const profile = library.voiceProfiles.create({
      name: 'Invented speaker',
      modelId: APPROVED_PROFILE_MODEL,
      embedding: Float32Array.from([1, 0]),
      sampleCount: 1,
    });
    await library.updateMeeting(id, { buildVoiceProfiles: true });
    await library.saveTranscript(id, twoSpeakerTranscript(before), before.revision);
    const old = await library.readTranscript(id);
    await library.saveTranscript(
      id,
      {
        ...old,
        speakers: old.speakers.map((s) =>
          s.id === 'speaker-2'
            ? { ...s, name: profile.name, userNamed: true, profileId: profile.id }
            : s,
        ),
      },
      old.revision,
    );
    await library.saveVoices(id, {
      modelId: APPROVED_PROFILE_MODEL,
      speakers: [
        { speakerId: 'speaker-1', embedding: Float32Array.from([1, 0]), segments: 1 },
        { speakerId: 'speaker-2', embedding: Float32Array.from([0, 1]), segments: 3 },
      ],
    });
    await library.reconcileContributions(id);
    const rows = library.voiceProfiles.meetingContributions(id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ profileId: profile.id, sampleCount: 3 });
    expect([...rows[0]!.embedding]).toEqual([0, 1]);
  });
});
