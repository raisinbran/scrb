// @vitest-environment node
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Library } from '@scrb/storage';
import {
  APPROVED_EMBEDDING_SHA256,
  APPROVED_PROFILE_MODEL,
  saveFinalVoices,
  startProfileMatching,
  toModelReplacement,
} from '@scrb/app-core';
import type { FinalTranscript } from '@scrb/transcription';
import { createMeetingHandlers } from './meetings.ts';
import { dispatchCall } from './dispatch.ts';

// Gate 4: "an imported file changes no profile unless the user turned that on for it".
// The same imported file is run with the choice off and on, through the same steps the import
// coordinator takes (save voices, apply the pass, match), then the owner names speakers by hand.
// Invented vectors only; no audio.
const at = (score: number) => [score, Math.sqrt(1 - score * score)];
const VOICES = [at(0.8), at(0.5), [0, 1]];
const transcript: FinalTranscript = {
  version: 1,
  durationMs: 4000,
  words: VOICES.map((_, i) => ({
    text: 'invented',
    startMs: i * 1000,
    endMs: i * 1000 + 500,
    confidence: 1,
    track: 'meeting' as const,
    speakerId: `s${i}`,
  })),
  turns: VOICES.map((_, i) => ({
    speakerId: `s${i}`,
    startMs: i * 1000,
    endMs: i * 1000 + 500,
    text: 'invented',
    firstWord: i,
    wordCount: 1,
  })),
  speakers: VOICES.map((embedding, i) => ({
    id: `s${i}`,
    label: `Speaker ${i + 1}`,
    speechMs: 500,
    embedding,
    embeddingSegments: 12,
  })),
  spans: [],
  models: { speech: 'invented', segmentation: 'invented', embedding: 'invented' },
  timing: { transcribeMs: 1, diarizeMs: 1 },
};

describe('imported file and voice profiles (Gate 4)', () => {
  let library: Library;
  beforeEach(async () => {
    library = await Library.open({ root: join(await mkdtemp(join(tmpdir(), 'scrb-g4i-')), 'lib') });
  });
  afterEach(() => library.close());

  /** An existing named profile standing on one earlier meeting, as a real one does. */
  const existingProfile = async () => {
    const earlier = await library.createMeeting({ title: 'Earlier', status: 'ready' });
    const made = library.voiceProfiles.create({
      name: 'Invented person',
      embedding: new Float32Array([1, 0]),
      sampleCount: 10,
      modelId: APPROVED_PROFILE_MODEL,
    });
    library.voiceProfiles.setContribution({
      profileId: made.id,
      meetingId: earlier.id,
      embedding: new Float32Array([1, 0]),
      sampleCount: 10,
      modelId: APPROVED_PROFILE_MODEL,
    });
    return made;
  };

  const runImport = async (buildVoiceProfiles: boolean) => {
    // The profile snapshot is taken before inference, as in the real import path.
    const matching = startProfileMatching(library, async () => APPROVED_EMBEDDING_SHA256);
    const { id } = await library.createMeeting({
      title: 'Imported',
      source: 'imported',
      status: 'importing',
      buildVoiceProfiles,
    });
    await library.applyFinalPass(id, toModelReplacement(transcript));
    await saveFinalVoices(library, id, transcript, 'model', async () => APPROVED_EMBEDDING_SHA256);
    await library.updateMeeting(id, { status: 'ready' });
    await matching(id, transcript, 'model', new AbortController().signal);
    return id;
  };

  const owner = async (id: string, profileId: string) => {
    const handlers = createMeetingHandlers(library, () => undefined);
    const listed = await dispatchCall(handlers, 'listSpeakerSuggestions', { meetingId: id });
    if (!listed.ok) throw new Error('list failed');
    const suggestions = listed.value as { speakerId: string; profileId: string }[];
    // The owner accepts the suggestion for s1 and names the unknown voice s2 by hand.
    for (const s of suggestions) {
      await dispatchCall(handlers, 'answerSpeakerSuggestion', {
        meetingId: id,
        speakerId: s.speakerId,
        profileId,
        accepted: true,
      });
    }
    await dispatchCall(handlers, 'renameSpeaker', {
      target: { kind: 'meetingSpeaker', meetingId: id, speakerId: 's2' },
      name: 'Invented newcomer',
    });
    return suggestions;
  };

  it('with the choice off: existing profiles may name speakers, but no profile is created, grown or linked', async () => {
    const p = await existingProfile();
    const before = JSON.stringify(library.voiceProfiles.list());
    const id = await runImport(false);
    expect(await library.readVoices(id)).toBeNull();
    const matched = await library.readTranscript(id);
    // Existing profiles may still assign names (s0 is a strong match to a mature profile).
    expect(matched.speakers.find((s) => s.id === 's0')?.profileId).toBe(p.id);
    const suggestions = await owner(id, p.id);
    expect(suggestions.map((s) => s.speakerId)).toEqual(['s1']);
    expect(JSON.stringify(library.voiceProfiles.list())).toBe(before);
    expect(library.voiceProfiles.contribution(p.id, id)).toBeNull();
    expect(library.voiceProfiles.list()).toHaveLength(1);
  });

  it('with the choice on: the same steps do build and grow profiles, so the check above can fail', async () => {
    const p = await existingProfile();
    const before = JSON.stringify(library.voiceProfiles.list());
    const id = await runImport(true);
    expect(await library.readVoices(id)).not.toBeNull();
    await owner(id, p.id);
    expect(JSON.stringify(library.voiceProfiles.list())).not.toBe(before);
    expect(library.voiceProfiles.contribution(p.id, id)?.sampleCount).toBe(12);
    expect(library.voiceProfiles.list()).toHaveLength(2);
  });
});
