// @vitest-environment node
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Library } from '@scrb/storage';
import {
  APPROVED_EMBEDDING_SHA256,
  APPROVED_PROFILE_MODEL,
  startProfileMatching,
  toModelReplacement,
} from '@scrb/app-core';
import type { FinalTranscript } from '@scrb/transcription';
import { createMeetingHandlers } from './meetings.ts';
import { dispatchCall } from './dispatch.ts';

// Gate 4: "every assignment can be undone". One test per way a speaker gets a name or a voice
// profile, each through the same backend calls the app makes, each checked by undo and redo.
// Invented vectors only; no audio.
const at = (score: number) => [score, Math.sqrt(1 - score * score)];
const result = (vectors: number[][], segments = 12): FinalTranscript => ({
  version: 1,
  durationMs: 4000,
  words: vectors.map((_, i) => ({
    text: `word${i}`,
    startMs: i * 1000,
    endMs: i * 1000 + 500,
    confidence: 1,
    track: 'meeting' as const,
    speakerId: `s${i}`,
  })),
  turns: vectors.map((_, i) => ({
    speakerId: `s${i}`,
    startMs: i * 1000,
    endMs: i * 1000 + 500,
    text: `word${i}`,
    firstWord: i,
    wordCount: 1,
  })),
  speakers: vectors.map((embedding, i) => ({
    id: `s${i}`,
    label: `Speaker ${i + 1}`,
    speechMs: 500,
    embedding,
    embeddingSegments: segments,
  })),
  spans: [],
  models: { speech: 'invented', segmentation: 'invented', embedding: 'invented' },
  timing: { transcribeMs: 1, diarizeMs: 1 },
});

describe('every speaker assignment can be undone (Gate 4)', () => {
  let library: Library;
  beforeEach(async () => {
    library = await Library.open({ root: join(await mkdtemp(join(tmpdir(), 'scrb-g4u-')), 'lib') });
  });
  afterEach(() => library.close());

  const handlers = () => createMeetingHandlers(library, () => undefined);
  const ok = async (name: string, request: unknown) => {
    const envelope = await dispatchCall(handlers(), name as never, request);
    if (!envelope.ok) throw new Error(`${name}: ${envelope.error.message}`);
    return envelope.value;
  };
  const profile = (overrides = {}) =>
    library.voiceProfiles.create({
      name: 'Invented person',
      embedding: new Float32Array([1, 0]),
      sampleCount: 10,
      modelId: APPROVED_PROFILE_MODEL,
      ...overrides,
    });
  const seed = async (vectors: number[][]) => {
    const transcript = result(vectors);
    const { id } = await library.createMeeting({
      title: 'Invented',
      status: 'ready',
      buildVoiceProfiles: true,
    });
    await library.applyFinalPass(id, toModelReplacement(transcript));
    await library.saveVoices(id, {
      modelId: APPROVED_PROFILE_MODEL,
      speakers: transcript.speakers.map((s) => ({
        speakerId: s.id,
        embedding: Float32Array.from(s.embedding ?? []),
        segments: s.embeddingSegments,
      })),
    });
    return { id, transcript };
  };
  const match = async (id: string, transcript: FinalTranscript) =>
    startProfileMatching(library, async () => APPROVED_EMBEDDING_SHA256)(
      id,
      transcript,
      'model',
      new AbortController().signal,
    );
  const speakers = async (id: string) => (await library.readTranscript(id)).speakers;
  const state = async (id: string) => ok('getUndoState', { meetingId: id });

  it('an automatic profile assignment', async () => {
    const p = profile();
    const { id, transcript } = await seed([at(0.8)]);
    await match(id, transcript);
    expect((await speakers(id))[0]?.profileId).toBe(p.id);
    expect(await state(id)).toMatchObject({ canUndo: true });
    await ok('undo', { meetingId: id });
    expect((await speakers(id))[0]).toMatchObject({ profileId: null });
    await ok('redo', { meetingId: id });
    expect((await speakers(id))[0]?.profileId).toBe(p.id);
  });

  it('accepting a suggested name, including the profile growth it caused', async () => {
    const p = profile({ sampleCount: 5 });
    const { id, transcript } = await seed([at(0.5)]);
    await match(id, transcript);
    const before = await speakers(id);
    await ok('answerSpeakerSuggestion', {
      meetingId: id,
      speakerId: 's0',
      profileId: p.id,
      accepted: true,
    });
    expect((await speakers(id))[0]).toMatchObject({ profileId: p.id, userNamed: true });
    expect(library.voiceProfiles.contribution(p.id, id)).not.toBeNull();
    await ok('undo', { meetingId: id });
    expect(await speakers(id)).toEqual(before);
    expect(library.voiceProfiles.contribution(p.id, id)).toBeNull();
    await ok('redo', { meetingId: id });
    expect((await speakers(id))[0]).toMatchObject({ profileId: p.id });
    // Known limitation, unchanged by this test: redo restores the name and link but not the
    // profile's voice contribution until the next reconcile (see profile-learning.test.ts).
  });

  it('naming a speaker by hand, including the new profile it created', async () => {
    const { id } = await seed([[0, 1]]);
    const before = await speakers(id);
    await ok('renameSpeaker', {
      target: { kind: 'meetingSpeaker', meetingId: id, speakerId: 's0' },
      name: 'Invented newcomer',
    });
    expect((await speakers(id))[0]).toMatchObject({ name: 'Invented newcomer', userNamed: true });
    expect(library.voiceProfiles.list()).toHaveLength(1);
    await ok('undo', { meetingId: id });
    expect(await speakers(id)).toEqual(before);
    expect(library.voiceProfiles.list()).toHaveLength(0);
    await ok('redo', { meetingId: id });
    expect((await speakers(id))[0]).toMatchObject({ name: 'Invented newcomer' });
  });

  it('merging two speakers in a meeting', async () => {
    const { id } = await seed([
      [1, 0],
      [0, 1],
    ]);
    const before = await speakers(id);
    await ok('mergeSpeakers', { kind: 'meetingSpeakers', meetingId: id, from: 's1', into: 's0' });
    expect((await speakers(id)).find((s) => s.id === 's1')?.mergedInto).toBe('s0');
    await ok('undo', { meetingId: id });
    expect(await speakers(id)).toEqual(before);
  });

  it('splitting a speaker, and giving words to another speaker', async () => {
    const { id } = await seed([
      [1, 0],
      [0, 1],
    ]);
    const before = await library.readTranscript(id);
    const first = before.segments[0]?.words[0]?.id as string;
    const range = { firstWordId: first, lastWordId: first };
    await ok('reassignSpeaker', { meetingId: id, range, speakerId: 's1' });
    expect((await library.readTranscript(id)).speakerOverrides).toHaveLength(1);
    await ok('undo', { meetingId: id });
    const undone = await library.readTranscript(id);
    expect(undone.speakerOverrides).toEqual(before.speakerOverrides);
    expect(undone.speakers).toEqual(before.speakers);
    // splitSpeaker undo, including after a restart, is covered in meetings.test.ts.
    await ok('splitSpeaker', { meetingId: id, range, newLabel: 'Invented split' });
    expect((await speakers(id)).length).toBe(before.speakers.length + 1);
    await ok('undo', { meetingId: id });
    expect((await library.readTranscript(id)).speakers).toEqual(before.speakers);
  });

  it('renaming and merging voice profiles', async () => {
    const one = profile({ name: 'Invented one' });
    const two = profile({ name: 'Invented two', embedding: new Float32Array([0, 1]) });
    await ok('renameSpeaker', { target: { kind: 'profile', profileId: one.id }, name: 'Changed' });
    expect(library.voiceProfiles.get(one.id)?.name).toBe('Changed');
    expect(await ok('getProfileUndoState', undefined)).toMatchObject({ canUndo: true });
    await ok('undoProfileChange', undefined);
    expect(library.voiceProfiles.get(one.id)?.name).toBe('Invented one');
    await ok('mergeSpeakers', { kind: 'profiles', from: one.id, into: two.id });
    expect(library.voiceProfiles.get(one.id)).toBeNull();
    await ok('undoProfileChange', undefined);
    expect(library.voiceProfiles.get(one.id)?.name).toBe('Invented one');
    expect(library.voiceProfiles.get(two.id)?.name).toBe('Invented two');
    await ok('redoProfileChange', undefined);
    expect(library.voiceProfiles.get(one.id)).toBeNull();
  });

  it('deleting a profile is a permanent removal, not an assignment, and offers no undo', async () => {
    const p = profile();
    await ok('deleteProfile', { profileId: p.id });
    expect(await ok('getProfileUndoState', undefined)).toMatchObject({ canUndo: false });
  });
});
