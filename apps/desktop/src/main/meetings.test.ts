// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeetingListItem, TranscriptPage } from '@scrb/contracts';
import { CorrectionConflictError, Library } from '@scrb/storage';
import { dispatchCall, type CallHandlers } from './dispatch.ts';
import { createMeetingHandlers } from './meetings.ts';

const MS = 1_000_000;

describe('createMeetingHandlers', () => {
  let library: Library;
  let handlers: CallHandlers;

  beforeEach(async () => {
    library = await Library.open({ root: mkdtempSync(join(tmpdir(), 'scrb-meetings-')) });
    handlers = createMeetingHandlers(library);
  });

  afterEach(() => library.close());

  const call = (
    name:
      | 'listMeetings'
      | 'getMeeting'
      | 'getTranscript'
      | 'deleteMeeting'
      | 'updateTerm'
      | 'searchMeetings'
      | 'getUndoState'
      | 'retryFinalPass'
      | 'updateMeeting',
    request: unknown,
  ) => dispatchCall(handlers, name, request);

  const value = async (name: Parameters<typeof call>[0], request: unknown) => {
    const envelope = await call(name, request);
    if (!envelope.ok) throw new Error(envelope.error.message);
    return envelope.value;
  };

  const recorded = (title: string, date: string) =>
    library.createMeeting({ title, date, source: 'recorded', status: 'ready', durationMs: 5000 });

  describe('final pass progress in the list', () => {
    const report = {
      meetingId: '',
      stage: 'transcribing' as const,
      fraction: 0.4,
      startedAt: '2026-11-27T10:00:00.000Z',
    };

    it('carries the current progress only while the final pass is running', async () => {
      const running = await library.createMeeting({
        title: 'Running',
        date: '2026-11-03T10:00:00Z',
        source: 'recorded',
        status: 'finalPassRunning',
        durationMs: 5000,
      });
      const done = await recorded('Done', '2026-11-04T10:00:00Z');
      const progress = new Map([
        [running.id, { ...report, meetingId: running.id }],
        [done.id, { ...report, meetingId: done.id }],
      ]);
      handlers = createMeetingHandlers(library, vi.fn(), undefined, {
        currentProgress: (id: string) => progress.get(id),
      } as never);
      const items = (await value('listMeetings', {})) as MeetingListItem[];
      expect(items.find((item) => item.id === running.id)?.finalPassProgress).toEqual({
        ...report,
        meetingId: running.id,
      });
      expect(items.find((item) => item.id === done.id)).not.toHaveProperty('finalPassProgress');
      progress.clear();
      const after = (await value('listMeetings', {})) as MeetingListItem[];
      expect(after.find((item) => item.id === running.id)).not.toHaveProperty('finalPassProgress');
    });
  });

  describe('updateMeeting', () => {
    it('renames, changes the date, or both, and search and the list use the result', async () => {
      const { id } = await recorded('Old name', '2026-11-03T10:00:00Z');
      const emit = vi.fn();
      handlers = createMeetingHandlers(library, emit);
      const renamed = (await value('updateMeeting', { meetingId: id, title: '  New name  ' })) as {
        title: string;
        startedAt: string;
      };
      expect(renamed).toMatchObject({ title: 'New name', startedAt: '2026-11-03T10:00:00Z' });
      const dated = (await value('updateMeeting', {
        meetingId: id,
        startedAt: '2026-11-13T09:30:00Z',
      })) as { title: string; startedAt: string };
      expect(dated).toMatchObject({ title: 'New name', startedAt: '2026-11-13T09:30:00Z' });
      const both = (await value('updateMeeting', {
        meetingId: id,
        title: 'Both',
        startedAt: '2026-11-14T08:00:00Z',
      })) as { title: string; startedAt: string };
      expect(both).toMatchObject({ title: 'Both', startedAt: '2026-11-14T08:00:00Z' });
      expect(emit).toHaveBeenCalledTimes(3);
      const listed = (await value('listMeetings', {})) as { id: string; title: string }[];
      expect(listed.find((m) => m.id === id)?.title).toBe('Both');
      const found = (await value('searchMeetings', { query: 'Both' })) as unknown[];
      expect(found).toHaveLength(1);
      expect(((await library.getMeeting(id)) as { title: string }).title).toBe('Both');
    });

    it('keeps the folder name and audio location', async () => {
      const { id } = await recorded('Folder stays', '2026-11-03T10:00:00Z');
      const before = library.meetingPaths(id);
      await value('updateMeeting', { meetingId: id, title: '../evil <b>x</b>' });
      expect(library.meetingPaths(id)).toEqual(before);
    });

    it('rejects blank titles, bad dates and unknown meetings', async () => {
      const { id } = await recorded('Keep', '2026-11-03T10:00:00Z');
      for (const request of [
        { meetingId: id, title: '   ' },
        { meetingId: id, title: '' },
        { meetingId: id, title: 'x'.repeat(301) },
        { meetingId: id, startedAt: 'yesterday' },
      ]) {
        const envelope = await call('updateMeeting', request);
        expect(envelope.ok).toBe(false);
      }
      const unknown = await call('updateMeeting', { meetingId: 'nope', title: 'X' });
      expect(unknown).toMatchObject({ ok: false, error: { code: 'notFound' } });
      expect((await library.getMeeting(id)).title).toBe('Keep');
    });
  });

  describe('speaker split', () => {
    const range = { firstWordId: 'w2', lastWordId: 'w2' };
    const speaker = (id: string) => ({
      id,
      label: id,
      name: null,
      profileId: null,
      userNamed: false,
      mergedInto: null,
    });
    const seed = async () => {
      const { id } = await recorded('Invented split', '2026-11-03T10:00:00Z');
      await library.appendSegments(
        id,
        [
          {
            id: 's1',
            speakerId: 'a',
            track: 'meeting',
            pass: 'final',
            words: [
              { id: 'w1', text: 'hello', startMs: 0, endMs: 400 },
              { id: 'w2', text: 'there', startMs: 500, endMs: 900 },
              { id: 'w3', text: 'again', startMs: 1000, endMs: 1400 },
            ],
          },
        ],
        [speaker('a'), speaker('b')],
      );
      return id;
    };
    const split = (meetingId: string, selected = range) =>
      dispatchCall(handlers, 'splitSpeaker', {
        meetingId,
        range: selected,
        newLabel: 'Invented voice',
      });

    it.each([
      {
        scenario: 'an unselected overlapping speaker word',
        secondSpeaker: 'b',
        secondStartMs: 400,
        secondEndMs: 600,
        lastSelectedId: 'w1',
      },
      {
        scenario: 'a selected overlapping word outside the override',
        secondSpeaker: 'a',
        secondStartMs: 200,
        secondEndMs: 300,
        lastSelectedId: 'w2',
      },
    ])('rejects split affecting $scenario', async (testCase) => {
      const { id: meetingId } = await recorded(
        'Invented overlapping split',
        '2026-11-03T10:00:00Z',
      );
      await library.appendSegments(
        meetingId,
        [
          {
            id: 's1',
            speakerId: 'a',
            track: 'meeting',
            pass: 'final',
            words: [{ id: 'w1', text: 'one', startMs: 0, endMs: 1000 }],
          },
          {
            id: 's2',
            speakerId: testCase.secondSpeaker,
            track: 'meeting',
            pass: 'final',
            words: [
              {
                id: 'w2',
                text: 'two',
                startMs: testCase.secondStartMs,
                endMs: testCase.secondEndMs,
              },
            ],
          },
        ],
        [speaker('a'), speaker('b')],
      );
      await library.saveGeneratedSummary(meetingId, {
        generatedAt: null,
        brief: null,
        full: null,
        actionItems: [],
        decisions: [],
        openQuestions: [],
        warnings: [],
      });
      const before = await library.readTranscript(meetingId);
      const beforeBytes = readFileSync(library.meetingPaths(meetingId).transcript, 'utf8');
      const summary = await library.readSummary(meetingId);
      const metadata = await library.getMeeting(meetingId);
      const emit = vi.fn();
      handlers = createMeetingHandlers(library, emit);

      expect(
        await split(meetingId, { firstWordId: 'w1', lastWordId: testCase.lastSelectedId }),
      ).toMatchObject({ ok: false, error: { code: 'conflict' } });
      expect(await library.readTranscript(meetingId)).toEqual(before);
      expect(readFileSync(library.meetingPaths(meetingId).transcript, 'utf8')).toBe(beforeBytes);
      expect(await library.readSummary(meetingId)).toEqual(summary);
      expect(await library.getMeeting(meetingId)).toEqual(metadata);
      expect(emit).not.toHaveBeenCalled();
    });

    it('reports an overlap refusal with its own message, not the stale-text one', async () => {
      const { id: meetingId } = await recorded('Invented overlap wording', '2026-11-03T10:00:00Z');
      await library.appendSegments(
        meetingId,
        [
          {
            id: 's1',
            speakerId: 'a',
            track: 'meeting',
            pass: 'final',
            words: [{ id: 'w1', text: 'one', startMs: 0, endMs: 1000 }],
          },
          {
            id: 's2',
            speakerId: 'b',
            track: 'meeting',
            pass: 'final',
            words: [{ id: 'w2', text: 'two', startMs: 400, endMs: 600 }],
          },
        ],
        [speaker('a'), speaker('b')],
      );
      handlers = createMeetingHandlers(library, vi.fn());
      const overlap = {
        ok: false,
        error: { code: 'conflict', message: 'These words overlap other speech.' },
      };
      expect(await split(meetingId, { firstWordId: 'w1', lastWordId: 'w1' })).toMatchObject(
        overlap,
      );
      expect(
        await dispatchCall(handlers, 'reassignSpeaker', {
          meetingId,
          range: { firstWordId: 'w1', lastWordId: 'w1' },
          speakerId: 'b',
        }),
      ).toMatchObject(overlap);
    });

    it('persists split undo across restarts', async () => {
      const meetingId = await seed();
      const unrelatedId = await seed();
      const unrelated = await library.readTranscript(unrelatedId);
      await library.applyCorrection(meetingId, {
        wordIds: ['w2'],
        replacement: 'Invented term',
        remember: true,
      });
      const before = await library.readTranscript(meetingId);
      const metadata = await library.getMeeting(meetingId);
      const terms = library.vocabulary.list();
      const profile = library.voiceProfiles.create({
        modelId: 'invented',
        embedding: new Float32Array([1, 0]),
        name: 'Unrelated voice',
      });
      await library.saveGeneratedSummary(meetingId, {
        generatedAt: null,
        brief: null,
        full: null,
        actionItems: [],
        decisions: [],
        openQuestions: [],
        warnings: [],
      });
      const emit = vi.fn((name: string, payload: unknown) => {
        if (name === 'transcriptChanged') {
          const persisted = JSON.parse(
            readFileSync(library.meetingPaths(meetingId).transcript, 'utf8'),
          ) as { revision: number };
          expect(payload).toMatchObject({ revision: persisted.revision });
          expect(persisted.revision).toBe(before.revision + 1);
        }
      });
      handlers = createMeetingHandlers(library, emit);
      const root = library.paths.root;

      const result = await split(meetingId);
      expect(result).toMatchObject({ ok: true, value: { speakerId: expect.any(String) } });
      if (!result.ok) throw new Error('Split failed');
      const { speakerId } = result.value as { speakerId: string };
      const saved = await library.readTranscript(meetingId);
      expect(saved.revision).toBe(before.revision + 1);
      expect(saved.undoStack).toHaveLength(before.undoStack.length + 1);
      expect(saved.speakers).toEqual([
        ...before.speakers,
        {
          id: speakerId,
          label: 'Invented voice',
          name: 'Invented voice',
          profileId: null,
          userNamed: true,
          mergedInto: null,
        },
      ]);
      expect(saved.speakerOverrides).toEqual([
        {
          id: expect.any(String),
          track: 'meeting',
          startMs: 500,
          endMs: 900,
          speakerId,
        },
      ]);
      expect(saved.segments).toEqual(before.segments);
      expect(saved.corrections).toEqual(before.corrections);
      expect(saved.gaps).toEqual(before.gaps);
      expect(await library.readTranscript(unrelatedId)).toEqual(unrelated);
      expect(await library.getMeeting(meetingId)).toEqual(metadata);
      expect(library.vocabulary.list()).toEqual(terms);
      expect(library.voiceProfiles.list()).toEqual([profile]);
      expect(await library.readSummary(meetingId)).toMatchObject({ outdated: true });
      expect(emit).toHaveBeenCalledWith('summaryOutdated', { meetingId });
      expect(emit).toHaveBeenCalledWith(
        'transcriptChanged',
        expect.objectContaining({
          meetingId,
          revision: saved.revision,
          speakers: expect.arrayContaining([expect.objectContaining({ id: speakerId })]),
        }),
      );
      await library.close();

      library = await Library.open({ root });
      handlers = createMeetingHandlers(library);
      expect(await library.readTranscript(meetingId)).toEqual(saved);
      expect(await value('getTranscript', { meetingId, offset: 0, limit: 10 })).toMatchObject({
        segments: [{ speakerId: 'a' }, { speakerId }, { speakerId: 'a' }],
        speakers: [{ id: 'a' }, { id: speakerId, label: 'Invented voice' }],
      });
      expect(await dispatchCall(handlers, 'undo', { meetingId })).toMatchObject({ ok: true });
      const undone = await library.readTranscript(meetingId);
      expect(undone.speakers).toEqual(before.speakers);
      expect(undone.speakerOverrides).toEqual(before.speakerOverrides);
      expect(undone.corrections).toEqual(before.corrections);
      await library.close();

      library = await Library.open({ root });
      handlers = createMeetingHandlers(library);
      expect(await dispatchCall(handlers, 'redo', { meetingId })).toMatchObject({ ok: true });
      const redone = await library.readTranscript(meetingId);
      expect(redone.speakers).toEqual(saved.speakers);
      expect(redone.speakerOverrides).toEqual(saved.speakerOverrides);
      expect(redone.segments).toEqual(saved.segments);
      expect(await library.readTranscript(unrelatedId)).toEqual(unrelated);
      expect(library.vocabulary.list()).toEqual(terms);
      expect(library.voiceProfiles.list()).toEqual([profile]);
    });

    it.each(['status', 'revision'] as const)('refuses split after %s changes', async (change) => {
      const meetingId = await seed();
      const original = library.splitSpeaker.bind(library);
      let changed = await library.readTranscript(meetingId);
      vi.spyOn(library, 'splitSpeaker').mockImplementationOnce(async (...args) => {
        if (change === 'status') {
          await library.updateMeeting(meetingId, { status: 'finalPassRunning' });
        } else {
          await library.renameSpeaker(meetingId, 'a', 'Concurrent name');
        }
        changed = await library.readTranscript(meetingId);
        return original(...args);
      });
      const emit = vi.fn();
      handlers = createMeetingHandlers(library, emit);

      expect(await split(meetingId)).toMatchObject({ ok: false, error: { code: 'conflict' } });
      expect(await library.readTranscript(meetingId)).toEqual(changed);
      expect(emit).not.toHaveBeenCalled();
    });

    it('rejects mixed speakers inside corrected tokens', async () => {
      const meetingId = await seed();
      await library.reassignSpeaker(meetingId, ['w2'], 'b');
      await library.applyCorrection(meetingId, {
        wordIds: ['w1', 'w2'],
        replacement: 'Invented phrase',
      });
      const before = await library.readTranscript(meetingId);
      const emit = vi.fn();
      handlers = createMeetingHandlers(library, emit);

      expect(await split(meetingId, { firstWordId: 'w1', lastWordId: 'w1' })).toMatchObject({
        ok: false,
        error: { code: 'conflict' },
      });
      expect(await library.readTranscript(meetingId)).toEqual(before);
      expect(emit).not.toHaveBeenCalled();
    });

    it.each(['latest override', 'merged identity'] as const)(
      'splits equivalent identities through %s',
      async (identity) => {
        const meetingId = await seed();
        await library.reassignSpeaker(meetingId, ['w1', 'w2'], 'b');
        if (identity === 'latest override') {
          await library.reassignSpeaker(meetingId, ['w1', 'w2'], 'a');
        } else {
          await library.mergeSpeakers(meetingId, 'b', 'a');
        }

        expect(await split(meetingId, { firstWordId: 'w1', lastWordId: 'w3' })).toMatchObject({
          ok: true,
        });
        const saved = await library.readTranscript(meetingId);
        expect(saved.speakerOverrides.at(-1)).toMatchObject({ startMs: 0, endMs: 1400 });
      },
    );
  });

  it('maps library rows to list items, newest first', async () => {
    const older = await recorded('Older', '2026-10-01T10:00:00.000Z');
    await library.applyFinalPass(older.id, {
      segments: [
        {
          id: 'segment-a',
          speakerId: 'speaker-a',
          track: 'meeting',
          pass: 'final',
          words: [{ id: 'word-a', text: 'hello', startMs: 10, endMs: 20 }],
        },
        {
          id: 'segment-b',
          speakerId: 'speaker-b',
          track: 'meeting',
          pass: 'final',
          words: [{ id: 'word-b', text: 'there', startMs: 30, endMs: 40 }],
        },
      ],
      speakers: ['speaker-a', 'speaker-b'].map((id) => ({
        id,
        label: id,
        name: null,
        profileId: null,
        userNamed: false,
        mergedInto: null,
      })),
    });
    const newer = await library.createMeeting({
      title: 'Newer',
      date: '2026-10-02T10:00:00.000Z',
      source: 'imported',
      status: 'recovered',
      durationMs: 9000,
    });
    expect(await value('listMeetings', {})).toEqual([
      {
        id: newer.id,
        title: 'Newer',
        startedAt: newer.date,
        durationMs: 9000,
        origin: 'imported',
        status: 'recovered',
        summaryState: 'notGenerated',
        speakerCount: 0,
      },
      expect.objectContaining({
        id: older.id,
        origin: 'recorded',
        status: 'ready',
        speakerCount: 2,
      }),
    ]);
    expect(await value('getMeeting', { meetingId: older.id })).toMatchObject({ speakerCount: 2 });
  });

  it('reads each transcript once for repeated listings and recounts after it changes', async () => {
    const meeting = await recorded('Counted', '2026-10-01T10:00:00.000Z');
    const speakers = ['a', 'b'].map((id) => ({
      id,
      label: id,
      name: null,
      profileId: null,
      userNamed: false,
      mergedInto: null,
    }));
    await library.applyFinalPass(meeting.id, {
      segments: speakers.map(({ id }, index) => ({
        id: `segment-${id}`,
        speakerId: id,
        track: 'meeting' as const,
        pass: 'final' as const,
        words: [{ id: `word-${id}`, text: id, startMs: index * 20, endMs: index * 20 + 10 }],
      })),
      speakers,
    });
    const reads = vi.spyOn(library, 'readTranscript');
    const counts = async () =>
      ((await value('listMeetings', {})) as { speakerCount: number }[]).map((m) => m.speakerCount);

    expect(await counts()).toEqual([2]);
    expect(await counts()).toEqual([2]);
    expect(reads).toHaveBeenCalledTimes(1);

    await library.mergeSpeakers(meeting.id, 'b', 'a');
    reads.mockClear();
    expect(await counts()).toEqual([1]);
    expect(reads).toHaveBeenCalledTimes(1);
  });

  it('passes needsManualResolution to the UI only when a speaker is flagged', async () => {
    const { id: meetingId } = await recorded('Flagged', '2026-10-03T11:00:00.000Z');
    const speaker = (id: string, needsManualResolution?: boolean) => ({
      id,
      label: id,
      name: null,
      profileId: null,
      userNamed: false,
      mergedInto: null,
      ...(needsManualResolution ? { needsManualResolution } : {}),
    });
    await library.applyFinalPass(meetingId, {
      segments: [
        {
          id: 's1',
          speakerId: 'a',
          track: 'meeting',
          pass: 'final',
          words: [{ id: 'w1', text: 'hello', startMs: 10, endMs: 20 }],
        },
        {
          id: 's2',
          speakerId: 'b',
          track: 'meeting',
          pass: 'final',
          words: [{ id: 'w2', text: 'again', startMs: 30, endMs: 40 }],
        },
      ],
      speakers: [speaker('a', true), speaker('b')],
    });
    const page = (await value('getTranscript', { meetingId, offset: 0, limit: 10 })) as {
      speakers: Array<{ id: string; needsManualResolution?: boolean }>;
    };
    expect(page.speakers.find((s) => s.id === 'a')?.needsManualResolution).toBe(true);
    const unflagged = page.speakers.find((s) => s.id === 'b');
    expect(unflagged).toBeDefined();
    expect(unflagged).not.toHaveProperty('needsManualResolution');
  });

  it('returns final text, and speakers with the You kind', async () => {
    const { id: meetingId } = await recorded('Spoken', '2026-10-03T10:00:00.000Z');
    await library.applyFinalPass(meetingId, {
      segments: [
        {
          id: 's1',
          speakerId: 'you',
          track: 'microphone',
          pass: 'final',
          words: [{ id: 'w1', text: 'hello', startMs: 10, endMs: 20 }],
        },
      ],
      speakers: [
        {
          id: 'you',
          label: 'You',
          name: null,
          profileId: null,
          userNamed: false,
          mergedInto: null,
        },
      ],
    });
    expect(await value('getTranscript', { meetingId, offset: 0, limit: 10 })).toMatchObject({
      totalSegments: 1,
      totalWords: 1,
      speakers: [{ id: 'you', label: 'You', kind: 'you' }],
      segments: [
        {
          track: 'microphone',
          startMs: 10,
          endMs: 20,
          words: [{ id: 'w1', text: 'hello', state: 'final', correctionId: null }],
        },
      ],
    });
  });

  it('shows transcriptionFailed without masking its status', async () => {
    const { id: meetingId } = await recorded('Failed', '2026-10-04T10:00:00.000Z');
    await library.updateMeeting(meetingId, {
      status: 'transcriptionFailed',
      transcriptionFailure:
        'Transcription could not run because its tools or models are missing. Your audio is saved.',
    });
    expect(await value('getMeeting', { meetingId })).toMatchObject({
      status: 'transcriptionFailed',
      transcriptionFailure:
        'Transcription could not run because its tools or models are missing. Your audio is saved.',
      hasAudio: false,
    });
    expect(await call('getTranscript', { meetingId, offset: 0, limit: 10 })).toEqual({
      ok: false,
      error: {
        code: 'internal',
        message:
          'Transcription could not run because its tools or models are missing. Your audio is saved.',
      },
    });
  });

  it('does not expose worker output, names or paths as a transcription failure', async () => {
    const { id } = await recorded('Synthetic', '2026-10-04T10:00:00.000Z');
    await library.updateMeeting(id, {
      status: 'transcriptionFailed',
      transcriptionFailure: 'Worker /Users/private/demo.m4a printed invented spoken names',
    });
    const detail = await value('getMeeting', { meetingId: id });
    expect(detail).toMatchObject({
      transcriptionFailure: 'Transcription stopped because of an error. Your audio is saved.',
    });
    expect(JSON.stringify(detail)).not.toContain('/Users/private');
    const page = await call('getTranscript', { meetingId: id, offset: 0, limit: 5 });
    expect(JSON.stringify(page)).not.toContain('/Users/private');
  });

  it('keeps segment ids for filtered searches, so a match can jump to its words', async () => {
    const recordedMeeting = await recorded('Synthetic recorded', '2026-10-15T10:00:00.000Z');
    await library.applyFinalPass(recordedMeeting.id, {
      segments: [
        {
          id: 'seg-search',
          track: 'meeting',
          speakerId: 'speaker',
          pass: 'final',
          words: [{ id: 'word-search', text: 'InventedSearch', startMs: 10, endMs: 40 }],
        },
      ],
      speakers: [
        {
          id: 'speaker',
          label: 'Speaker 1',
          name: null,
          profileId: null,
          userNamed: false,
          mergedInto: null,
        },
      ],
    });
    await library.createMeeting({
      title: 'InventedSearch imported',
      date: '2026-10-15T10:00:00.000Z',
      source: 'imported',
      status: 'ready',
    });
    expect(
      await value('searchMeetings', {
        query: 'InventedSearch',
        filter: { origin: 'recorded', from: '2026-10-15', to: '2026-10-15' },
      }),
    ).toMatchObject([
      {
        meeting: { id: recordedMeeting.id },
        matches: [{ segmentId: 'seg-search', startMs: 10 }],
      },
    ]);
    expect(
      await value('searchMeetings', {
        query: 'InventedSearch',
        filter: { from: '2026-10-16' },
      }),
    ).toEqual([]);
  });

  it('only retries a failed pass with sealed audio and an available queue', async () => {
    const meeting = await recorded('Synthetic retry', '2026-10-15T10:00:00.000Z');
    await library.updateMeeting(meeting.id, { status: 'transcriptionFailed' });
    expect(await call('retryFinalPass', { meetingId: meeting.id })).toMatchObject({
      ok: false,
      error: { code: 'conflict' },
    });
    const paths = library.meetingPaths(meeting.id);
    writeFileSync(join(paths.audioMicrophone, '000.opus'), 'invented');
    writeFileSync(
      join(paths.audioMicrophone, 'chunks.json'),
      JSON.stringify({
        chunks: [{ file: '000.opus', startNs: 0, endNs: 1_000_000 }],
      }),
    );
    const enqueue = vi.fn();
    const events = vi.fn();
    handlers = createMeetingHandlers(library, events, undefined, { enqueue } as never);
    expect(await call('retryFinalPass', { meetingId: meeting.id })).toMatchObject({ ok: true });
    expect(enqueue).toHaveBeenCalledExactlyOnceWith(meeting.id);
    await library.updateMeeting(meeting.id, { status: 'transcriptionFailed' });
    enqueue.mockClear();
    await Promise.all([
      call('retryFinalPass', { meetingId: meeting.id }),
      call('retryFinalPass', { meetingId: meeting.id }),
    ]);
    expect(enqueue).toHaveBeenCalledExactlyOnceWith(meeting.id);
    expect(events).toHaveBeenCalledWith(
      'meetingChanged',
      expect.objectContaining({
        id: meeting.id,
        status: 'finalPassRunning',
      }),
    );
    expect(await call('retryFinalPass', { meetingId: meeting.id })).toMatchObject({
      ok: false,
      error: { code: 'conflict' },
    });
  });

  it('re-processes a finished meeting and remembers its status', async () => {
    const meeting = await recorded('Synthetic reprocess', '2026-10-15T10:00:00.000Z');
    const paths = library.meetingPaths(meeting.id);
    writeFileSync(join(paths.audioMicrophone, '000.opus'), 'invented');
    writeFileSync(
      join(paths.audioMicrophone, 'chunks.json'),
      JSON.stringify({ chunks: [{ file: '000.opus', startNs: 0, endNs: 1_000_000 }] }),
    );
    const enqueue = vi.fn();
    handlers = createMeetingHandlers(library, vi.fn(), undefined, { enqueue } as never);
    expect(await call('retryFinalPass', { meetingId: meeting.id })).toMatchObject({ ok: true });
    expect(enqueue).toHaveBeenCalledExactlyOnceWith(meeting.id);
    expect(await library.getMeeting(meeting.id)).toMatchObject({
      status: 'finalPassRunning',
      statusBeforeReprocess: 'ready',
    });
    await library.updateMeeting(meeting.id, { status: 'ready' });
    const busy = vi.fn();
    handlers = createMeetingHandlers(library, vi.fn(), undefined, {
      enqueue: busy,
      isBusy: () => true,
    } as never);
    expect(await call('retryFinalPass', { meetingId: meeting.id })).toMatchObject({
      ok: false,
      error: { code: 'conflict' },
    });
    expect(busy).not.toHaveBeenCalled();
    await library.updateMeeting(meeting.id, { status: 'recording' });
    expect(await call('retryFinalPass', { meetingId: meeting.id })).toMatchObject({
      ok: false,
      error: { code: 'conflict' },
    });
  });

  it('applies the origin and date filter', async () => {
    const october = await recorded('October', '2026-10-15T10:00:00.000Z');
    await recorded('November', '2026-11-15T10:00:00.000Z');
    const filter = { origin: 'recorded', from: '2026-10-15', to: '2026-10-15' };
    expect(await value('listMeetings', { filter })).toMatchObject([{ id: october.id }]);
    expect(await value('listMeetings', { filter: { origin: 'imported' } })).toEqual([]);
  });

  it('merges gaps from both tracks and pauses in timeline order, in milliseconds', async () => {
    const meeting = await recorded('Gaps', '2026-10-15T10:00:00.000Z');
    const { audio, audioMicrophone, audioMeeting } = library.meetingPaths(meeting.id);
    const span = (kind: string, track: string, startMs: number, endMs: number) => ({
      kind,
      track,
      startNs: startMs * MS,
      endNs: endMs * MS,
    });
    writeFileSync(
      join(audioMeeting, 'chunks.json'),
      JSON.stringify({ gaps: [span('possiblyMissing', 'meeting', 3000, 3500)] }),
    );
    writeFileSync(
      join(audioMicrophone, 'chunks.json'),
      JSON.stringify({ gaps: [span('audioMissing', 'microphone', 1000, 1500.4)] }),
    );
    writeFileSync(
      join(audio, 'session.log'),
      [
        { event: 'pause', atNs: 2000 * MS, seq: 1 },
        { event: 'resume', atNs: 2500 * MS, seq: 2 },
      ]
        .map((line) => JSON.stringify(line))
        .join('\n'),
    );

    const detail = await value('getMeeting', { meetingId: meeting.id });
    expect(detail).toMatchObject({
      id: meeting.id,
      gaps: [
        { kind: 'audioMissing', track: 'microphone', startMs: 1000, endMs: 1500 },
        { kind: 'paused', track: 'both', startMs: 2000, endMs: 2500 },
        { kind: 'possiblyMissing', track: 'meeting', startMs: 3000, endMs: 3500 },
      ],
    });
    expect(detail).not.toHaveProperty('recoveredEndMs');
  });

  it('has no gaps before the audio is sealed, and marks where a recovered meeting ended', async () => {
    const meeting = await library.createMeeting({
      title: 'Crashed',
      source: 'recorded',
      status: 'recovered',
      durationMs: 7000,
    });
    expect(await value('getMeeting', { meetingId: meeting.id })).toMatchObject({
      gaps: [],
      recoveredEndMs: 7000,
    });
  });

  it('still opens a meeting whose gap record is damaged', async () => {
    const meeting = await recorded('Damaged', '2026-10-15T10:00:00.000Z');
    const { audioMeeting } = library.meetingPaths(meeting.id);
    mkdirSync(audioMeeting, { recursive: true });
    writeFileSync(join(audioMeeting, 'chunks.json'), '{ cut off');
    expect(await value('getMeeting', { meetingId: meeting.id })).toMatchObject({ gaps: [] });
  });

  it('gives a real meeting an empty transcript and summary', async () => {
    const { id: meetingId } = await recorded('Empty', '2026-10-15T10:00:00.000Z');
    expect(await value('getTranscript', { meetingId, offset: 0, limit: 10 })).toEqual({
      meetingId,
      revision: 0,
      totalSegments: 0,
      totalWords: 0,
      segments: [],
      speakers: [],
      hiddenCounts: { fillers: 0, repeats: 0 },
      hideableCounts: { fillers: 0, repeats: 0 },
    });
    expect(await dispatchCall(handlers, 'getSummary', { meetingId })).toMatchObject({
      ok: true,
      value: {
        meetingId,
        state: 'notGenerated',
        narrative: { brief: null, full: null },
        actionItems: [],
      },
    });
  });

  describe('hiding filler and repeated words', () => {
    const texts = ['we', 'we', 'um', 'agree', 'um', 'go'];
    const setup = async (hide: { fillers: boolean; repeats: boolean }) => {
      const meeting = await recorded('Invented hiding', '2026-12-18T10:00:00.000Z');
      await library.appendSegments(meeting.id, [
        {
          id: 's1',
          track: 'meeting',
          speakerId: 'person',
          pass: 'final',
          words: texts.map((text, i) => ({
            id: `w${i}`,
            text,
            startMs: i * 400,
            endMs: i * 400 + 300,
          })),
        },
      ]);
      handlers = createMeetingHandlers(
        library,
        undefined,
        undefined,
        null,
        () => false,
        () => hide,
      );
      return meeting.id;
    };
    const page = async (meetingId: string) =>
      (await value('getTranscript', { meetingId, offset: 0, limit: 10 })) as {
        segments: { words: { id: string; text: string; startMs: number }[] }[];
        hiddenCounts: unknown;
        hideableCounts: unknown;
        totalWords: number;
      };

    it('shows every word, with counts, while both switches are off', async () => {
      const id = await setup({ fillers: false, repeats: false });
      const result = await page(id);
      expect(result.segments[0]?.words.map((w) => w.text)).toEqual(texts);
      expect(result.hiddenCounts).toEqual({ fillers: 0, repeats: 0 });
      expect(result.hideableCounts).toEqual({ fillers: 2, repeats: 1 });
    });

    it('hides words and widens the kept word to the whole stammer', async () => {
      const id = await setup({ fillers: true, repeats: true });
      const result = await page(id);
      expect(result.segments[0]?.words.map((w) => w.text)).toEqual(['we', 'agree', 'go']);
      expect(result.segments[0]?.words[0]).toMatchObject({ id: 'w0', startMs: 0 });
      expect(result.totalWords).toBe(3);
      expect(result.hiddenCounts).toEqual({ fillers: 2, repeats: 1 });
    });

    it('edits the full stored span between the selected visible words', async () => {
      const id = await setup({ fillers: true, repeats: true });
      const done = await dispatchCall(handlers, 'applyCorrection', {
        meetingId: id,
        range: { firstWordId: 'w0', lastWordId: 'w3' },
        text: 'We agree',
        remember: false,
      });
      expect(done).toMatchObject({ ok: true });
      const stored = await library.readTranscript(id);
      expect(stored.corrections[0]?.wordIds).toEqual(['w0', 'w1', 'w2', 'w3']);
      expect(stored.segments[0]?.words).toHaveLength(6);
    });
  });

  it('corrects a saved phrase, re-edits it, and keeps undo/redo state', async () => {
    const meeting = await recorded('Synthetic', '2026-10-15T10:00:00.000Z');
    const meetingId = meeting.id;
    await library.appendSegments(meetingId, [
      {
        id: 's1',
        track: 'meeting',
        speakerId: 'person',
        pass: 'live',
        words: [
          { id: 'a', text: 'red', startMs: 10, endMs: 20 },
          { id: 'b', text: 'blue', startMs: 21, endMs: 30 },
          { id: 'c', text: 'green', startMs: 31, endMs: 40 },
        ],
      },
    ]);
    const change = (firstWordId: string, lastWordId: string, text: string) =>
      dispatchCall(handlers, 'applyCorrection', {
        meetingId,
        range: { firstWordId, lastWordId },
        text,
        remember: false,
      });
    expect(await change('a', 'b', 'purple')).toMatchObject({
      ok: true,
      value: { canUndo: true, canRedo: false },
    });
    const page = await value('getTranscript', { meetingId, offset: 0, limit: 10 });
    expect(page).toMatchObject({
      segments: [{ words: [{ id: 'a', text: 'purple', state: 'corrected' }, { id: 'c' }] }],
    });
    expect(await change('b', 'c', 'wrong')).toMatchObject({
      ok: false,
      error: { code: 'conflict' },
    });
    expect(await change('a', 'a', 'violet')).toMatchObject({ ok: true });
    expect((await library.readTranscript(meetingId)).corrections[0]).toMatchObject({
      replacement: 'violet',
      original: { text: 'red blue' },
    });
    expect(await dispatchCall(handlers, 'undo', { meetingId })).toMatchObject({
      ok: true,
      value: { canUndo: true, canRedo: true },
    });
    expect(await dispatchCall(handlers, 'redo', { meetingId })).toMatchObject({
      ok: true,
      value: { canUndo: true, canRedo: false },
    });
  });

  it('dispatches generated live word IDs for remembered and unremembered corrections across reopen', async () => {
    const root = library.paths.root;
    const meetingId = (await recorded('Invented live correction', '2026-11-16T10:00:00Z')).id;
    const sourceId = 'invented-live-segment';
    const liveWordId = (startMs: number) => {
      const text = 'Austin';
      const prefix = `live-word-${createHash('sha256').update(sourceId).digest('hex')}-`;
      const key = JSON.stringify([sourceId, startMs, startMs + 250, text]);
      return `${prefix}${createHash('sha256').update(key).update('0').digest('hex')}`;
    };
    const unrememberedId = liveWordId(1200);
    const rememberedId = liveWordId(1600);
    expect(unrememberedId).toHaveLength(139);
    expect(rememberedId).toHaveLength(139);
    await library.appendSegments(meetingId, [
      {
        id: sourceId,
        track: 'meeting',
        speakerId: 'speaker-1',
        pass: 'live',
        words: [
          { id: unrememberedId, text: 'Austin', startMs: 1200, endMs: 1450 },
          { id: rememberedId, text: 'Austin', startMs: 1600, endMs: 1850 },
        ],
      },
    ]);
    const edits = createMeetingHandlers(library);
    const read = async () =>
      (await value('getTranscript', { meetingId, offset: 0, limit: 10 })) as TranscriptPage;
    const apply = (wordId: string, remember: boolean) =>
      dispatchCall(edits, 'applyCorrection', {
        meetingId,
        range: { firstWordId: wordId, lastWordId: wordId },
        text: 'Alstom',
        remember,
      });

    expect(await apply(unrememberedId, false)).toMatchObject({
      ok: true,
      value: { canUndo: true, canRedo: false },
    });
    expect((await read()).segments[0]?.words.map((word) => word.text)).toEqual([
      'Alstom',
      'Austin',
    ]);
    expect(library.vocabulary.list().some((term) => term.term === 'Alstom')).toBe(false);
    expect(await dispatchCall(edits, 'undo', { meetingId })).toMatchObject({ ok: true });
    expect((await read()).segments[0]?.words[0]?.text).toBe('Austin');
    expect(await dispatchCall(edits, 'redo', { meetingId })).toMatchObject({ ok: true });
    expect((await read()).segments[0]?.words[0]?.text).toBe('Alstom');

    expect(await apply(rememberedId, true)).toMatchObject({
      ok: true,
      value: { canUndo: true, canRedo: false },
    });
    expect((await read()).segments[0]?.words.map((word) => word.text)).toEqual([
      'Alstom',
      'Alstom',
    ]);
    expect(library.vocabulary.list().some((term) => term.term === 'Alstom')).toBe(true);
    expect(await dispatchCall(edits, 'undo', { meetingId })).toMatchObject({ ok: true });
    expect((await read()).segments[0]?.words[1]?.text).toBe('Austin');
    expect(await dispatchCall(edits, 'redo', { meetingId })).toMatchObject({ ok: true });

    await library.close();
    library = await Library.open({ root });
    handlers = createMeetingHandlers(library);
    const reopened = (await value('getTranscript', {
      meetingId,
      offset: 0,
      limit: 10,
    })) as TranscriptPage;
    expect(reopened.segments[0]?.words.map((word) => word.text)).toEqual(['Alstom', 'Alstom']);
    expect(library.vocabulary.list().some((term) => term.term === 'Alstom')).toBe(true);
  });

  it('keeps a single-word correction and a speaker rename in one meeting, across a reopen', async () => {
    const root = mkdtempSync(join(tmpdir(), 'scrb-edit-reopen-'));
    let store = await Library.open({ root });
    try {
      const make = async (title: string, date: string) => {
        const meeting = await store.createMeeting({
          title,
          date,
          source: 'recorded',
          status: 'ready',
          durationMs: 5000,
        });
        const profile = store.voiceProfiles.create({
          modelId: 'invented-model',
          embedding: new Float32Array([1, 0]),
          meetingId: meeting.id,
        });
        await store.applyFinalPass(meeting.id, {
          segments: [
            {
              id: 's1',
              track: 'meeting',
              speakerId: 'speaker-1',
              pass: 'final',
              words: [
                { id: 'w1', text: 'hello', startMs: 0, endMs: 100 },
                { id: 'w2', text: 'wrold', startMs: 200, endMs: 300 },
              ],
            },
          ],
          speakers: [
            {
              id: 'speaker-1',
              label: 'Speaker 1',
              name: null,
              profileId: profile.id,
              userNamed: false,
              mergedInto: null,
            },
          ],
        });
        return { id: meeting.id, profileName: profile.name };
      };
      const first = await make('Edit one', '2026-10-15T10:00:00.000Z');
      const second = await make('Edit two', '2026-10-16T10:00:00.000Z');
      const edits = createMeetingHandlers(store);
      expect(
        await dispatchCall(edits, 'applyCorrection', {
          meetingId: first.id,
          range: { firstWordId: 'w2', lastWordId: 'w2' },
          text: 'world',
          remember: false,
        }),
      ).toMatchObject({ ok: true, value: { canUndo: true } });
      expect(
        await dispatchCall(edits, 'renameSpeaker', {
          target: { kind: 'meetingSpeaker', meetingId: first.id, speakerId: 'speaker-1' },
          name: 'Ana',
        }),
      ).toMatchObject({ ok: true });

      await store.close();
      store = await Library.open({ root });
      const reopened = createMeetingHandlers(store);
      const page = async (meetingId: string): Promise<TranscriptPage> => {
        const envelope = await dispatchCall(reopened, 'getTranscript', {
          meetingId,
          offset: 0,
          limit: 10,
        });
        if (!envelope.ok) throw new Error(envelope.error.message);
        return envelope.value as TranscriptPage;
      };
      const edited = await page(first.id);
      expect(edited.segments[0]?.words.map((word) => word.text)).toEqual(['hello', 'world']);
      expect(edited.speakers[0]?.label).toBe('Ana');
      const untouched = await page(second.id);
      expect(untouched.segments[0]?.words.map((word) => word.text)).toEqual(['hello', 'wrold']);
      expect(untouched.speakers[0]?.label).not.toBe('Ana');
      expect(store.voiceProfiles.list().map((profile) => profile.name)).not.toContain('Ana');
      expect(store.voiceProfiles.list().map((profile) => profile.name)).toContain(
        first.profileName,
      );
      expect(await dispatchCall(reopened, 'getUndoState', { meetingId: first.id })).toMatchObject({
        ok: true,
        value: { canUndo: true },
      });
      expect(await dispatchCall(reopened, 'getUndoState', { meetingId: second.id })).toMatchObject({
        ok: true,
        value: { canUndo: false },
      });
      await dispatchCall(reopened, 'undo', { meetingId: first.id });
      expect((await page(first.id)).speakers[0]?.label).not.toBe('Ana');
    } finally {
      await store.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('emits revisioned transcript changes only after a persisted correction', async () => {
    const meetingId = (await recorded('Events', '2026-10-15T10:00:00.000Z')).id;
    await library.appendSegments(meetingId, [
      {
        id: 's1',
        track: 'meeting',
        speakerId: 'person',
        pass: 'live',
        words: [{ id: 'w1', text: 'original', startMs: 1, endMs: 2 }],
      },
    ]);
    const revisions: number[] = [];
    const emitting = createMeetingHandlers(library, (name, payload) => {
      if (name === 'transcriptChanged') revisions.push((payload as { revision: number }).revision);
    });
    const result = await dispatchCall(emitting, 'applyCorrection', {
      meetingId,
      range: { firstWordId: 'w1', lastWordId: 'w1' },
      text: 'changed',
      remember: true,
    });
    expect(result).toMatchObject({ ok: true });
    expect(revisions).toEqual([(await library.readTranscript(meetingId)).revision]);
  });

  it('deletes a recorded meeting and verifies the folder and index are gone', async () => {
    const { id: meetingId } = await recorded('Remove', '2026-10-15T10:00:00.000Z');
    expect(await dispatchCall(handlers, 'deleteMeeting', { meetingId })).toEqual({
      ok: true,
      value: { verified: true, remaining: [] },
    });
    expect(library.listMeetings()).toHaveLength(0);
  });

  it.each(['recording', 'importing', 'finalPassRunning'] as const)(
    'refuses to delete a meeting with active status %s',
    async (status) => {
      const meeting = await library.createMeeting({ title: 'Busy', status });
      const result = await dispatchCall(handlers, 'deleteMeeting', { meetingId: meeting.id });
      expect(result).toMatchObject({ ok: false, error: { code: 'conflict' } });
      expect(library.listMeetings()).toHaveLength(1);
    },
  );

  it('names what a failed delete left in plain language, not as paths', async () => {
    const meeting = await recorded('Stuck', '2026-10-15T10:00:00.000Z');
    const spy = vi.spyOn(library, 'deleteMeeting').mockResolvedValue({
      meetingId: meeting.id,
      ok: false,
      remaining: [join(library.paths.root, 'meetings', '.deleting-x')],
    });
    expect(await value('deleteMeeting', { meetingId: meeting.id })).toEqual({
      verified: false,
      remaining: ['Meeting files'],
    });
    spy.mockRestore();
  });

  it('passes removeLearnedData through and reports what was removed', async () => {
    const meeting = await recorded('Learned', '2026-10-15T10:00:00.000Z');
    const spy = vi.spyOn(library, 'deleteMeeting').mockResolvedValue({
      meetingId: meeting.id,
      ok: true,
      remaining: [],
      learned: { profiles: 1, terms: 2, profilesFailed: 0, transcriptChanges: [] },
    });
    expect(
      await value('deleteMeeting', { meetingId: meeting.id, removeLearnedData: true }),
    ).toEqual({
      verified: true,
      remaining: [],
      learnedDataRemoved: { profiles: 1, terms: 2 },
    });
    expect(spy).toHaveBeenCalledWith(meeting.id, false, true);
    spy.mockRestore();
  });

  it('says so when a requested voice profile removal could not finish', async () => {
    const meeting = await recorded('Learned', '2026-10-15T10:00:00.000Z');
    const spy = vi.spyOn(library, 'deleteMeeting').mockResolvedValue({
      meetingId: meeting.id,
      ok: true,
      remaining: [],
      learned: { profiles: 0, terms: 1, profilesFailed: 1, transcriptChanges: [] },
    });
    expect(
      await value('deleteMeeting', { meetingId: meeting.id, removeLearnedData: true }),
    ).toEqual({
      verified: false,
      remaining: ['Voice profiles that could not be removed'],
      learnedDataRemoved: { profiles: 0, terms: 1 },
    });
    spy.mockRestore();
  });

  it('opens a meeting after its audio folder is removed', async () => {
    const meeting = await recorded('No audio', '2026-10-15T10:00:00.000Z');
    await library.deleteAudio(meeting.id);
    expect(await value('getMeeting', { meetingId: meeting.id })).toMatchObject({ gaps: [] });
  });

  it('removes deleted profile links from stored speakers and saved history', async () => {
    const meeting = await recorded('Voice test', '2026-10-15T10:00:00.000Z');
    const profile = library.voiceProfiles.create({
      modelId: 'invented-model',
      embedding: new Float32Array([1, 0]),
      meetingId: meeting.id,
    });
    await library.applyFinalPass(meeting.id, {
      segments: [
        {
          id: 's1',
          track: 'meeting',
          speakerId: 'speaker-1',
          pass: 'final',
          words: [{ id: 'w1', text: 'synthetic', startMs: 0, endMs: 100 }],
        },
      ],
      speakers: [
        {
          id: 'speaker-1',
          label: 'Speaker 1',
          name: 'Demo',
          profileId: profile.id,
          userNamed: true,
          mergedInto: null,
        },
      ],
    });
    await library.renameSpeaker(meeting.id, 'speaker-1', 'Renamed demo');
    const result = await dispatchCall(handlers, 'deleteProfile', { profileId: profile.id });
    expect(result).toMatchObject({ ok: true });
    expect(library.voiceProfiles.get(profile.id)).toBeNull();

    const stored = await library.readTranscript(meeting.id);
    expect(stored.speakers[0]?.profileId).toBeNull();
    for (const entry of [...stored.undoStack, ...stored.redoStack]) {
      for (const patch of entry.speakers) {
        expect(patch.before?.profileId ?? null).toBeNull();
        expect(patch.after?.profileId ?? null).toBeNull();
      }
    }
    await library.undo(meeting.id);
    expect((await library.readTranscript(meeting.id)).speakers[0]?.profileId).toBeNull();

    await library.redo(meeting.id);
    expect((await library.readTranscript(meeting.id)).speakers[0]?.profileId).toBeNull();
  });

  it('removes a deleted profile link waiting in redo history', async () => {
    const meeting = await recorded('Voice redo', '2026-10-15T10:00:00.000Z');
    const profile = library.voiceProfiles.create({
      modelId: 'invented-model',
      embedding: new Float32Array([1, 0]),
      meetingId: meeting.id,
    });
    await library.applyFinalPass(meeting.id, {
      segments: [],
      speakers: [
        {
          id: 'speaker-1',
          label: 'Speaker 1',
          name: 'Demo',
          profileId: profile.id,
          userNamed: true,
          mergedInto: null,
        },
      ],
    });
    await library.renameSpeaker(meeting.id, 'speaker-1', 'Renamed demo');
    await library.undo(meeting.id);
    await dispatchCall(handlers, 'deleteProfile', { profileId: profile.id });
    await library.redo(meeting.id);
    expect((await library.readTranscript(meeting.id)).speakers[0]?.profileId).toBeNull();
  });

  it('skips a damaged transcript, logs safely, unlinks a readable one, and deletes the profile', async () => {
    const broken = await recorded('Synthetic corrupt', '2026-10-15T10:00:00.000Z');
    const readable = await recorded('Synthetic intact', '2026-10-16T10:00:00.000Z');
    const profile = library.voiceProfiles.create({
      modelId: 'synthetic-model',
      embedding: new Float32Array([1, 0]),
      meetingId: broken.id,
    });
    library.voiceProfiles.grow(profile.id, new Float32Array([1, 0]), 1, readable.id);
    await library.appendSegments(
      readable.id,
      [],
      [
        {
          id: 'speaker-a',
          label: 'Speaker 1',
          name: null,
          profileId: profile.id,
          userNamed: false,
          mergedInto: null,
        },
      ],
    );
    writeFileSync(
      library.meetingPaths(broken.id).transcript,
      '{"schemaVersion":2,"secret":"invented speech"',
    );

    expect(await dispatchCall(handlers, 'deleteProfile', { profileId: profile.id })).toMatchObject({
      ok: true,
    });
    expect(library.voiceProfiles.get(profile.id)).toBeNull();
    expect((await library.readTranscript(readable.id)).speakers[0]?.profileId).toBeNull();
    await library.logger.flush();
    const log = await import('node:fs/promises').then(({ readFile }) =>
      readFile(
        join(library.paths.logs, 'scrb-' + new Date().toISOString().slice(0, 10) + '.log'),
        'utf8',
      ),
    );
    expect(log).toContain('profile-unlink-transcript-unreadable');
    expect(log).not.toContain('invented speech');
  });

  it.each(['recording', 'importing', 'finalPassRunning'] as const)(
    'refuses profile deletion for a busy damaged %s transcript',
    async (status) => {
      const meeting = await library.createMeeting({ title: 'Synthetic busy', status });
      const profile = library.voiceProfiles.create({
        modelId: 'synthetic-model',
        embedding: new Float32Array([1, 0]),
        meetingId: meeting.id,
      });
      writeFileSync(library.meetingPaths(meeting.id).transcript, '{not valid');
      expect(
        await dispatchCall(handlers, 'deleteProfile', { profileId: profile.id }),
      ).toMatchObject({
        ok: false,
        error: { code: 'conflict' },
      });
      expect(library.voiceProfiles.get(profile.id)).not.toBeNull();
    },
  );

  it('still deletes a profile linked to a meeting whose transcription failed', async () => {
    const meeting = await recorded('Failed', '2026-10-15T10:00:00.000Z');
    const profile = library.voiceProfiles.create({
      modelId: 'invented-model',
      embedding: new Float32Array([1, 0]),
      meetingId: meeting.id,
    });
    await library.appendSegments(
      meeting.id,
      [],
      [
        {
          id: 'speaker-1',
          label: 'Speaker 1',
          name: 'Demo',
          profileId: profile.id,
          userNamed: true,
          mergedInto: null,
        },
      ],
    );
    await library.updateMeeting(meeting.id, { status: 'transcriptionFailed' });

    expect(await dispatchCall(handlers, 'deleteProfile', { profileId: profile.id })).toMatchObject({
      ok: true,
    });
    expect(library.voiceProfiles.get(profile.id)).toBeNull();
  });

  it('does not flag a summary as outdated when a voice profile is unlinked', async () => {
    const meeting = await recorded('Summary', '2026-10-15T10:00:00.000Z');
    const profile = library.voiceProfiles.create({
      modelId: 'invented-model',
      embedding: new Float32Array([1, 0]),
      meetingId: meeting.id,
    });
    await library.applyFinalPass(meeting.id, {
      segments: [],
      speakers: [
        {
          id: 'speaker-1',
          label: 'Speaker 1',
          name: 'Demo',
          profileId: profile.id,
          userNamed: true,
          mergedInto: null,
        },
      ],
    });
    await library.saveGeneratedSummary(meeting.id, {
      generatedAt: null,
      brief: null,
      full: null,
      actionItems: [],
      decisions: [],
      openQuestions: [],
      warnings: [],
    });
    await dispatchCall(handlers, 'deleteProfile', { profileId: profile.id });
    expect((await library.readSummary(meeting.id))?.outdated).toBe(false);
  });

  it('gives a real date for a profile whose meetings were all deleted', async () => {
    const meeting = await recorded('Gone', '2026-10-15T10:00:00.000Z');
    const profile = library.voiceProfiles.create({
      modelId: 'invented-model',
      embedding: new Float32Array([1, 0]),
      meetingId: meeting.id,
    });
    await library.deleteMeeting(meeting.id);
    const result = await dispatchCall(handlers, 'listProfiles', undefined);
    expect(result).toMatchObject({ ok: true, value: [{ lastHeardAt: profile.updatedAt }] });
  });

  it('refuses clips for a profile that does not exist', async () => {
    const result = await dispatchCall(handlers, 'getProfileClips', { profileId: 'missing' });
    expect(result).toMatchObject({ ok: false, error: { code: 'notFound' } });
  });

  it('gives no clips for a profile whose meetings have no saved audio', async () => {
    const meeting = await recorded('No audio', '2026-10-15T10:00:00.000Z');
    const profile = library.voiceProfiles.create({
      modelId: 'invented-model',
      embedding: new Float32Array([1, 0]),
      meetingId: meeting.id,
    });
    const result = await dispatchCall(handlers, 'getProfileClips', { profileId: profile.id });
    expect(result).toMatchObject({ ok: true, value: { clips: [] } });
  });

  it('derives lastHeardAt from meetings rather than renaming the voice profile', async () => {
    const meeting = await recorded('Voice', '2026-10-15T10:00:00.000Z');
    const profile = library.voiceProfiles.create({
      modelId: 'invented-model',
      embedding: new Float32Array([1, 0]),
      meetingId: meeting.id,
    });
    const before = await dispatchCall(handlers, 'listProfiles', undefined);
    library.voiceProfiles.rename(profile.id, 'Renamed');
    const after = await dispatchCall(handlers, 'listProfiles', undefined);
    expect(before).toMatchObject({ ok: true });
    expect(after).toMatchObject({ ok: true });
    if (before.ok && after.ok) {
      const first = (before.value as { lastHeardAt: string | null }[])[0];
      const next = (after.value as { lastHeardAt: string | null }[])[0];
      expect(first?.lastHeardAt).toBe(meeting.date);
      expect(next?.lastHeardAt).toBe(first?.lastHeardAt);
    }
  });

  it('returns the whole term from updateTerm and refuses a duplicate name', async () => {
    const first = library.vocabulary.remember({ term: 'Rosmont' });
    library.vocabulary.remember({ term: 'Quillon' });
    expect(await value('updateTerm', { id: first.id, patch: { enabled: false } })).toEqual(
      expect.objectContaining({ enabled: false, history: expect.any(Array) }),
    );
    expect(
      await dispatchCall(handlers, 'updateTerm', { id: first.id, patch: { term: 'quillon' } }),
    ).toMatchObject({ ok: false, error: { code: 'conflict' } });
  });

  describe('vocabulary suggestions', () => {
    const suggestion = {
      meetingId: 'm1',
      correctionId: 'c1',
      term: 'Marlow Quay',
      misheard: ['marlo key'],
      correctionCount: 3,
      meetingCount: 2,
    };
    const listed = () =>
      vi
        .spyOn(library, 'listVocabularySuggestions')
        .mockResolvedValue({ suggestions: [suggestion], incomplete: false, truncated: false });

    it('lists suggestions by the representative correction id', async () => {
      listed();
      expect(await dispatchCall(handlers, 'listVocabularySuggestions', undefined)).toEqual({
        ok: true,
        value: [
          {
            id: 'c1',
            term: 'Marlow Quay',
            misheard: ['marlo key'],
            correctionCount: 3,
            meetingCount: 2,
          },
        ],
      });
    });

    it('accepts through storage without telling the UI the summary is outdated', async () => {
      listed();
      const accept = vi.spyOn(library, 'acceptVocabularySuggestion').mockResolvedValue({} as never);
      const emit = vi.fn();
      handlers = createMeetingHandlers(library, emit);
      expect(
        await dispatchCall(handlers, 'answerVocabularySuggestion', { id: 'c1', accepted: true }),
      ).toMatchObject({ ok: true });
      expect(accept).toHaveBeenCalledWith('m1', 'c1');
      expect(emit).not.toHaveBeenCalled();
    });

    it('saves a dismissal as plain text', async () => {
      listed();
      const dismiss = vi.spyOn(library, 'dismissVocabularySuggestion');
      const accept = vi.spyOn(library, 'acceptVocabularySuggestion');
      expect(
        await dispatchCall(handlers, 'answerVocabularySuggestion', { id: 'c1', accepted: false }),
      ).toMatchObject({ ok: true });
      expect(dismiss).toHaveBeenCalledWith('Marlow Quay');
      expect(accept).not.toHaveBeenCalled();
    });

    it('reports a changed or unknown suggestion as a conflict', async () => {
      listed();
      vi.spyOn(library, 'acceptVocabularySuggestion').mockRejectedValue(
        new CorrectionConflictError('The suggestion changed'),
      );
      expect(
        await dispatchCall(handlers, 'answerVocabularySuggestion', { id: 'c1', accepted: true }),
      ).toMatchObject({ ok: false, error: { code: 'conflict' } });
      expect(
        await dispatchCall(handlers, 'answerVocabularySuggestion', { id: 'gone', accepted: true }),
      ).toMatchObject({ ok: false, error: { code: 'conflict' } });
    });
  });

  it('tells the UI the summary is outdated after undo as well as an edit', async () => {
    const events: string[] = [];
    const emitting = createMeetingHandlers(library, (name) => void events.push(name));
    const meeting = await recorded('Summary', '2026-10-15T10:00:00.000Z');
    await library.appendSegments(meeting.id, [
      {
        id: 's1',
        track: 'meeting',
        speakerId: 'person',
        pass: 'live',
        words: [{ id: 'w1', text: 'hello', startMs: 0, endMs: 100 }],
      },
    ]);
    const edit = {
      meetingId: meeting.id,
      range: { firstWordId: 'w1', lastWordId: 'w1' },
      text: 'Hullo',
      remember: false,
    };
    expect((await dispatchCall(emitting, 'applyCorrection', edit)).ok).toBe(true);
    vi.spyOn(library, 'readSummary').mockResolvedValue({} as never);
    events.length = 0;
    expect((await dispatchCall(emitting, 'undo', { meetingId: meeting.id })).ok).toBe(true);
    expect(events).toContain('summaryOutdated');
  });

  it('opens a real meeting folder but refuses a link that leaves the library', async () => {
    const opened: string[] = [];
    const opening = createMeetingHandlers(library, undefined, async (folder) => {
      opened.push(folder);
      return '';
    });
    const meeting = await recorded('Folders', '2026-10-15T10:00:00.000Z');
    const paths = library.meetingPaths(meeting.id);
    const open = (folder: string) =>
      dispatchCall(opening, 'openMeetingFolder', { meetingId: meeting.id, folder });
    expect((await open('meeting')).ok).toBe(true);
    expect(opened).toHaveLength(1);
    rmSync(paths.exports, { recursive: true });
    symlinkSync(tmpdir(), paths.exports);
    expect(await open('exports')).toMatchObject({
      ok: false,
      error: { code: 'permissionDenied' },
    });
    expect(opened).toHaveLength(1);
  });

  it('refuses deletion while an audio writer lock exists', async () => {
    const meeting = await recorded('Locked', '2026-10-15T10:00:00.000Z');
    writeFileSync(join(library.meetingPaths(meeting.id).audio, 'writer.lock'), 'synthetic');
    expect(await dispatchCall(handlers, 'deleteMeeting', { meetingId: meeting.id })).toMatchObject({
      ok: false,
      error: { code: 'conflict' },
    });
    expect(library.listMeetings()).toHaveLength(1);
  });

  it('audio-only deletion removes session logs and metadata, retaining transcript and meeting', async () => {
    const meeting = await recorded('Audio', '2026-10-15T10:00:00.000Z');
    const audio = library.meetingPaths(meeting.id).audio;
    writeFileSync(join(audio, 'session.log'), 'synthetic');
    writeFileSync(join(audio, 'session.json'), '{"synthetic":true}');
    const result = await library.deleteAudio(meeting.id);
    expect(result).toMatchObject({ ok: true, remaining: [] });
    expect((await library.getMeeting(meeting.id)).audioDeletedAt).not.toBeNull();
    expect((await library.readTranscript(meeting.id)).meetingId).toBe(meeting.id);
    expect(await library.deleteAudio(meeting.id)).toMatchObject({ ok: true });
  });

  it.each(['getMeeting', 'getSummary', 'deleteMeeting'] as const)(
    'reports an unknown meeting as notFound from %s',
    async (name) => {
      const envelope = await dispatchCall(handlers, name, { meetingId: 'meeting-long' });
      expect(envelope).toMatchObject({ ok: false, error: { code: 'notFound' } });
    },
  );
});
