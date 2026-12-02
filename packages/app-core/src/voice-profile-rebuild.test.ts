import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Library } from '@scrb/storage';
import type { FinalSpeaker } from '@scrb/transcription';
import { APPROVED_EMBEDDING_SHA256 } from './profile-matching.ts';
import { rebuildMissingVoiceProfiles } from './voice-profile-rebuild.ts';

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

    expect(first).toEqual({ rebuilt: 1, skippedExisting: 0, skippedMissingAudio: 0 });
    expect(second).toEqual({ rebuilt: 0, skippedExisting: 1, skippedMissingAudio: 0 });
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

    expect(result).toEqual({ rebuilt: 0, skippedExisting: 0, skippedMissingAudio: 1 });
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

    await expect(
      rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, { fingerprint: approved }),
    ).rejects.toThrow('interrupted fixture run');
    expect((await library.getMeeting(id)).buildVoiceProfiles).toBe(true);
    expect(await library.readVoices(id)).toBeNull();

    const resumed = await rebuildMissingVoiceProfiles(library, '/approved.onnx', embed, {
      fingerprint: approved,
    });

    expect(resumed.rebuilt).toBe(1);
    expect(embed).toHaveBeenCalledTimes(2);
    expect(await library.readVoices(id)).not.toBeNull();
  });
});
