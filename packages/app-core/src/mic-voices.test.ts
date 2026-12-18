import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Library } from '@scrb/storage';
import type { FinalTranscript } from '@scrb/transcription';
import { hasMicEdits, toModelReplacement } from './final-pass.ts';
import {
  APPROVED_EMBEDDING_SHA256,
  APPROVED_PROFILE_MODEL,
  startProfileMatching,
} from './profile-matching.ts';
import { saveFinalVoices } from './voices.ts';

const approved = async (): Promise<string> => APPROVED_EMBEDDING_SHA256;

function transcript(extraId: string): FinalTranscript {
  const w = (text: string, s: number, speakerId: string, track: 'mic' | 'meeting') => ({
    text,
    startMs: s,
    endMs: s + 400,
    confidence: 1,
    track,
    speakerId,
  });
  return {
    version: 1,
    durationMs: 4000,
    words: [
      w('a', 0, 'you', 'mic'),
      w('b', 1000, extraId, 'mic'),
      w('c', 2000, 'speaker-1', 'meeting'),
    ],
    turns: [
      { speakerId: 'you', startMs: 0, endMs: 400, text: 'a', firstWord: 0, wordCount: 1 },
      { speakerId: extraId, startMs: 1000, endMs: 1400, text: 'b', firstWord: 1, wordCount: 1 },
      { speakerId: 'speaker-1', startMs: 2000, endMs: 2400, text: 'c', firstWord: 2, wordCount: 1 },
    ],
    speakers: [
      { id: 'you', label: 'You', speechMs: 400, embeddingSegments: 0 },
      {
        id: extraId,
        label: 'Speaker 3',
        speechMs: 400,
        embedding: [1, 0, 0],
        embeddingSegments: 9,
      },
      {
        id: 'speaker-1',
        label: 'Speaker 2',
        speechMs: 400,
        embedding: [1, 0, 0],
        embeddingSegments: 9,
      },
    ],
    spans: [],
    models: { speech: 's', segmentation: 'g', embedding: 'e' },
    timing: { transcribeMs: 1, diarizeMs: 1 },
  };
}

describe('mic voices stay out of profiles', () => {
  let library: Library;
  beforeEach(async () => {
    library = await Library.open({
      root: join(mkdtempSync(join(tmpdir(), 'scrb-micv-')), 'library'),
    });
  });
  afterEach(() => library.close());

  const meeting = async (): Promise<string> =>
    (
      await library.createMeeting({
        title: 'Invented',
        status: 'finalPassRunning',
        buildVoiceProfiles: true,
      })
    ).id;

  it('voices.json holds the meeting voice but not a mic voice with a valid embedding', async () => {
    const id = await meeting();
    await saveFinalVoices(library, id, transcript('mic-1'), '/model.onnx', approved);
    expect((await library.readVoices(id))?.speakers.map((s) => s.speakerId)).toEqual(['speaker-1']);
  });

  it('profile matching names the meeting voice but not an identical mic voice', async () => {
    const seed = await meeting();
    const made = library.voiceProfiles.create({
      name: 'Invented Ann',
      modelId: APPROVED_PROFILE_MODEL,
      embedding: Float32Array.from([1, 0, 0]),
      sampleCount: 20,
    });
    library.voiceProfiles.setContribution({
      profileId: made.id,
      meetingId: seed,
      embedding: Float32Array.from([1, 0, 0]),
      sampleCount: 20,
      modelId: APPROVED_PROFILE_MODEL,
    });
    const profileOf = async (extraId: string): Promise<string | null> => {
      const id = await meeting();
      const t = transcript(extraId);
      await library.updateMeeting(id, { status: 'ready' });
      await library.applyFinalPass(id, toModelReplacement(t));
      await saveFinalVoices(library, id, t, '/model.onnx', approved);
      await library.reconcileContributions(id);
      await startProfileMatching(library, approved)(
        id,
        t,
        '/model.onnx',
        new AbortController().signal,
      );
      const saved = await library.readTranscript(id);
      return saved.speakers.find((x) => x.id === extraId)?.profileId ?? null;
    };
    expect(await profileOf('speaker-2')).toBe(made.id); // control: a meeting voice is matched
    expect(await profileOf('mic-1')).toBeNull();
  });
});

describe('hasMicEdits', () => {
  it('sees renames, merges and mic-track overrides, not model labels', async () => {
    const library = await Library.open({
      root: join(mkdtempSync(join(tmpdir(), 'scrb-micv-')), 'library'),
    });
    const { id } = await library.createMeeting({ title: 'Invented', status: 'finalPassRunning' });
    await library.applyFinalPass(id, toModelReplacement(transcript('mic-1')));
    expect(hasMicEdits(await library.readTranscript(id))).toBe(false);
    await library.renameSpeaker(id, 'mic-1', 'Invented Bo');
    expect(hasMicEdits(await library.readTranscript(id))).toBe(true);
    library.close();
  });
});
