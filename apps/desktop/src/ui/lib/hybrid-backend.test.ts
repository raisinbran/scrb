import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ContractError, type Backend } from '@scrb/contracts';
import { createHybridBackend } from './hybrid-backend.ts';
import { MockBackend } from '../mocks/index.ts';

describe('createHybridBackend', () => {
  let mock: MockBackend;

  beforeEach(() => {
    window.localStorage.clear();
    mock = new MockBackend();
  });

  const realReturning = async () => {
    const settings = {
      ...(await mock.call('getSettings')),
      theme: 'dark' as const,
      location: { country: 'US', usState: 'IL' },
    };
    return { call: vi.fn(async () => settings), on: vi.fn() } as unknown as Backend;
  };

  it('lists, searches and announces only real meetings without sample meetings', async () => {
    const realOn = vi.fn(() => () => undefined);
    const real = { call: vi.fn(async () => []), on: realOn } as unknown as Backend;
    const mockOn = vi.spyOn(mock, 'on');
    const backend = createHybridBackend(real, mock, { sampleMeetings: false });

    await expect(backend.call('listMeetings', {})).resolves.toEqual([]);
    await expect(backend.call('searchMeetings', { query: 'budget' })).resolves.toEqual([]);
    backend.on('meetingChanged', () => undefined);
    backend.on('finalPassProgress', () => undefined);

    expect(realOn).toHaveBeenCalledTimes(2);
    expect(mockOn).not.toHaveBeenCalled();
  });

  it('never answers a sample meeting by id without sample meetings', async () => {
    const [sample] = await mock.call('listMeetings', {});
    const real = {
      call: vi.fn(async (name: string) => {
        if (name === 'getSettings') return mock.call('getSettings');
        throw new ContractError({ code: 'notFound', message: 'Meeting not found.' });
      }),
      on: vi.fn(),
    } as unknown as Backend;
    const mockCall = vi.spyOn(mock, 'call');
    const backend = createHybridBackend(real, mock, { sampleMeetings: false });

    await expect(backend.call('getMeeting', { meetingId: sample!.id })).rejects.toThrow(
      'Meeting not found.',
    );
    expect(mockCall).not.toHaveBeenCalledWith('getMeeting', { meetingId: sample!.id });
  });

  it('keeps the sample meetings for development builds', async () => {
    const real = { call: vi.fn(async () => []), on: vi.fn() } as unknown as Backend;
    const listed = await createHybridBackend(real, mock).call('listMeetings', {});
    expect(listed.length).toBeGreaterThan(0);
  });

  it('sends settings to the real backend and copies them to the mock', async () => {
    const real = await realReturning();
    const backend = createHybridBackend(real, mock);
    expect((await backend.call('getSettings')).theme).toBe('dark');
    expect((await mock.call('getSettings')).location.usState).toBe('IL');
  });

  it('routes shared-library notice reads and dismissals to the real library', async () => {
    const realCall = vi.fn(async (name: string) =>
      name === 'getSharedLibraryNotice' ? 'Shared library notice.' : undefined,
    );
    const real = { call: realCall, on: vi.fn() } as unknown as Backend;
    const mockCall = vi.spyOn(mock, 'call');
    const backend = createHybridBackend(real, mock);

    await expect(backend.call('getSharedLibraryNotice')).resolves.toBe('Shared library notice.');
    await backend.call('dismissSharedLibraryNotice');

    expect(realCall).toHaveBeenCalledWith('getSharedLibraryNotice', undefined);
    expect(realCall).toHaveBeenCalledWith('dismissSharedLibraryNotice', undefined);
    expect(mockCall).not.toHaveBeenCalledWith('getSharedLibraryNotice', undefined);
    expect(mockCall).not.toHaveBeenCalledWith('dismissSharedLibraryNotice', undefined);
  });

  it('moves the library on the real backend and never on the mock', async () => {
    const real = {
      call: vi.fn(async (name: string) =>
        name === 'pickStorageLocation'
          ? { ...(await mock.call('getSettings')), storageLocation: '/real/new' }
          : undefined,
      ),
      on: vi.fn(),
    } as unknown as Backend;
    const mockCall = vi.spyOn(mock, 'call');
    const settings = await createHybridBackend(real, mock).call('pickStorageLocation');
    expect(settings?.storageLocation).toBe('/real/new');
    expect(mockCall).not.toHaveBeenCalledWith('pickStorageLocation', undefined);
  });

  it('shows the real refusal when the library did not open, and leaves the stored folder alone', async () => {
    const before = (await mock.call('getSettings')).storageLocation;
    const real = {
      call: vi.fn(async () => {
        throw new ContractError({ code: 'notImplemented', message: 'No library.' });
      }),
      on: vi.fn(),
    } as unknown as Backend;
    await expect(createHybridBackend(real, mock).call('pickStorageLocation')).rejects.toMatchObject(
      {
        code: 'notImplemented',
      },
    );
    expect((await mock.call('getSettings')).storageLocation).toBe(before);
  });

  it('leaves other calls on the mock', async () => {
    const real = await realReturning();
    await createHybridBackend(real, mock).call('checkModelUpdates');
    expect(real.call).not.toHaveBeenCalledWith('checkModelUpdates', undefined);
  });

  it('asks the real backend for setup status, and the mock when the library did not open', async () => {
    const real = {
      call: vi.fn(async (name: string) => {
        if (name === 'getSetupStatus') return { locationSet: true };
        throw new ContractError({ code: 'notImplemented', message: 'No library.' });
      }),
      on: vi.fn(),
    } as unknown as Backend;
    expect(await createHybridBackend(real, mock).call('getSetupStatus')).toEqual({
      locationSet: true,
    });
    const closed = {
      call: vi.fn(async () => {
        throw new ContractError({ code: 'notImplemented', message: 'No library.' });
      }),
      on: vi.fn(),
    } as unknown as Backend;
    expect(await createHybridBackend(closed, mock).call('getSetupStatus')).toEqual(
      await mock.call('getSetupStatus'),
    );
  });

  it('reveals an export on the side that saved it', async () => {
    const real = {
      call: vi.fn(async () => {
        throw new ContractError({ code: 'notFound', message: 'No such export.' });
      }),
      on: vi.fn(),
    } as unknown as Backend;
    const mockCall = vi.spyOn(mock, 'call').mockResolvedValue(undefined as never);
    await createHybridBackend(real, mock).call('revealExport', { exportId: 'export-1' });
    expect(real.call).toHaveBeenCalledWith('revealExport', { exportId: 'export-1' });
    expect(mockCall).toHaveBeenCalledWith('revealExport', { exportId: 'export-1' });
  });

  it('sends About information to the real backend, never the mock', async () => {
    const real = { call: vi.fn(async () => undefined), on: vi.fn() } as unknown as Backend;
    const mockCall = vi.spyOn(mock, 'call');
    const backend = createHybridBackend(real, mock);
    await backend.call('getAppInfo');
    await backend.call('getLicenses');
    expect(real.call).toHaveBeenCalledWith('getAppInfo', undefined);
    expect(real.call).toHaveBeenCalledWith('getLicenses', undefined);
    expect(mockCall).not.toHaveBeenCalledWith('getAppInfo', undefined);
    expect(mockCall).not.toHaveBeenCalledWith('getLicenses', undefined);
  });

  it('sends the vocabulary calls to the real backend, not the mock', async () => {
    const real = { call: vi.fn(async () => undefined), on: vi.fn() } as unknown as Backend;
    const mockCall = vi.spyOn(mock, 'call');
    const backend = createHybridBackend(real, mock);
    const requests: [string, unknown][] = [
      ['listTerms', undefined],
      ['listVocabularySuggestions', undefined],
      ['answerVocabularySuggestion', { id: 's1', accepted: true }],
      ['updateTerm', { id: 't1', patch: { enabled: false } }],
      ['deleteTerm', { id: 't1' }],
      ['getVocabularyUndoState', undefined],
      ['undoVocabulary', undefined],
      ['redoVocabulary', undefined],
    ];
    for (const [name, request] of requests) {
      await (backend.call as (n: string, r?: unknown) => Promise<unknown>)(name, request);
      expect(real.call).toHaveBeenCalledWith(name, request);
      expect(mockCall).not.toHaveBeenCalledWith(name, request);
    }
  });

  it('falls back to the mock for vocabulary when the library did not open', async () => {
    const real = {
      call: vi.fn(async (name: string) => {
        if (name === 'listTerms')
          throw new ContractError({ code: 'notImplemented', message: 'No.' });
        return undefined;
      }),
      on: vi.fn(),
    } as unknown as Backend;
    const terms = await createHybridBackend(real, mock).call('listTerms');
    expect(terms).toEqual(await mock.call('listTerms'));
    expect(terms.length).toBeGreaterThan(0);
  });

  it('sends the source pickers to the real backend without copying them to the mock', async () => {
    const devices = [{ id: 'uid', name: 'Mic', isSystemDefault: true, transport: 'usb' }];
    const real = {
      call: vi.fn(async (name: string) => (name === 'listInputDevices' ? devices : undefined)),
      on: vi.fn(),
    } as unknown as Backend;
    const backend = createHybridBackend(real, mock);
    expect(await backend.call('listInputDevices')).toEqual(devices);
    await backend.call('listMeetingApps');
    const selection = { micDeviceId: 'uid', meetingAppId: 'com.example.app' };
    await backend.call('selectSources', selection);
    expect(real.call).toHaveBeenCalledWith('listMeetingApps', undefined);
    expect(real.call).toHaveBeenCalledWith('selectSources', selection);
    expect((await mock.call('getSettings')).audio.meetingAppId).toBe('app-teams');
  });

  it('routes the idle microphone check and its status to real capture', async () => {
    const listeners = new Map<string, (payload: never) => void>();
    const real = {
      call: vi.fn(async (name: string) =>
        name === 'getSettings' ? mock.call('getSettings') : undefined,
      ),
      on: vi.fn((name: string, listener: (payload: never) => void) => {
        listeners.set(name, listener);
        return () => {
          listeners.delete(name);
        };
      }),
    } as unknown as Backend;
    const mockCall = vi.spyOn(mock, 'call');
    const backend = createHybridBackend(real, mock);
    const sources = { micDeviceId: null, meetingAppId: 'whole-computer' };
    const observer = vi.fn();
    const off = backend.on('audioCheck', observer);
    expect(real.on).toHaveBeenCalledWith('audioCheck', observer);

    await backend.call('startAudioCheck', { sources });
    expect(real.call).toHaveBeenCalledWith('startAudioCheck', { sources });
    expect(mockCall).not.toHaveBeenCalledWith('startAudioCheck', { sources });
    const status = {
      active: true,
      micDevice: null,
      micResult: 'hearing',
      meetingResult: 'notChecked',
    };
    listeners.get('audioCheck')?.(status as never);
    expect(observer).toHaveBeenCalledWith(status);

    await backend.call('stopAudioCheck');
    expect(real.call).toHaveBeenCalledWith('stopAudioCheck', undefined);
    expect(mockCall).not.toHaveBeenCalledWith('stopAudioCheck', undefined);
    off();
    expect(listeners.has('audioCheck')).toBe(false);
  });

  it('brings the mock up to date before any other call', async () => {
    const real = await realReturning();
    await createHybridBackend(real, mock).call('checkModelUpdates');
    expect((await mock.call('getSettings')).location.usState).toBe('IL');
  });

  it('falls back to the mock when the library did not open', async () => {
    const failure = new ContractError({ code: 'notImplemented', message: 'No.' });
    const real = {
      call: vi.fn(async () => {
        throw failure;
      }),
      on: vi.fn(),
    } as unknown as Backend;
    const settings = await createHybridBackend(real, mock).call('updateSettings', {
      theme: 'dark',
    });
    expect(settings.theme).toBe('dark');
  });

  describe('meetings', () => {
    const REAL_ID = 'real-meeting';
    const item = {
      id: REAL_ID,
      title: 'Real',
      startedAt: '2020-01-01T00:00:00.000Z',
      durationMs: 1000,
      origin: 'recorded',
      status: 'ready',
      summaryState: 'notGenerated',
      speakerCount: 0,
    };
    const summary = { meetingId: REAL_ID, state: 'notGenerated' };
    const transcript = { meetingId: REAL_ID, segments: [] };
    const deleteFailure = new ContractError({ code: 'notImplemented', message: 'Not yet.' });

    /** A library holding one real meeting. */
    const realWithMeeting = () =>
      ({
        call: vi.fn(async (name: string, request?: { meetingId?: string }) => {
          if (name === 'listMeetings') return [item];
          if (name === 'searchMeetings') return [{ meeting: item, matches: [] }];
          if (name === 'getSettings') return mock.call('getSettings');
          if (request?.meetingId !== REAL_ID) {
            throw new ContractError({ code: 'notFound', message: 'Gone.' });
          }
          if (name === 'getMeeting') return { ...item, gaps: [] };
          if (name === 'getTranscript') return transcript;
          if (name === 'getSummary') return summary;
          throw deleteFailure;
        }),
        on: vi.fn(),
      }) as unknown as Backend;

    it('lists real meetings before the samples, even when a sample is newer', async () => {
      const samples = await mock.call('listMeetings', {});
      const listed = await createHybridBackend(realWithMeeting(), mock).call('listMeetings', {});
      expect(listed.map(({ id }) => id)).toEqual([REAL_ID, ...samples.map(({ id }) => id)]);
    });

    it('searches real meetings as well as the samples', async () => {
      const found = await createHybridBackend(realWithMeeting(), mock).call('searchMeetings', {
        query: 'real',
      });
      expect(found[0]?.meeting.id).toBe(REAL_ID);
    });

    it('passes the filter to both sides', async () => {
      const real = realWithMeeting();
      const filter = { origin: 'imported' as const };
      const listed = await createHybridBackend(real, mock).call('listMeetings', { filter });
      expect(real.call).toHaveBeenCalledWith('listMeetings', { filter });
      expect(listed.slice(1).every(({ origin }) => origin === 'imported')).toBe(true);
    });

    it('answers for a real meeting from the real backend', async () => {
      const backend = createHybridBackend(realWithMeeting(), mock);
      const page = { meetingId: REAL_ID, offset: 0, limit: 10 };
      expect((await backend.call('getMeeting', { meetingId: REAL_ID })).title).toBe('Real');
      expect(await backend.call('getTranscript', page)).toEqual(transcript);
      expect(await backend.call('getSummary', { meetingId: REAL_ID })).toEqual(summary);
    });

    it('sends playback of a real meeting to the real clock and its events back', async () => {
      const real = realWithMeeting();
      const backend = createHybridBackend(real, mock);
      backend.on('playbackPosition', vi.fn());
      expect(real.on).toHaveBeenCalledWith('playbackPosition', expect.any(Function));
      const request = { meetingId: REAL_ID, positionMs: 0 };
      await backend.call('seekAudio', request).catch(() => undefined);
      await backend.call('getPlaybackMedia', request).catch(() => undefined);
      await backend.call('pauseAudio', { meetingId: REAL_ID }).catch(() => undefined);
      expect(real.call).toHaveBeenCalledWith('seekAudio', request);
      expect(real.call).toHaveBeenCalledWith('getPlaybackMedia', request);
      expect(real.call).toHaveBeenCalledWith('pauseAudio', { meetingId: REAL_ID });
    });

    it('routes real meeting operations without touching mock meetings', async () => {
      const answer = { owner: 'real' };
      const realFailure = new ContractError({ code: 'notImplemented', message: 'Not ready.' });
      const real = {
        call: vi.fn(
          async (
            name: string,
            request?: { meetingId?: string; target?: { meetingId?: string } },
          ) => {
            if (name === 'getSettings') return mock.call('getSettings');
            if (name === 'getMeeting') {
              if (request?.meetingId === REAL_ID) return { ...item, gaps: [] };
              throw new ContractError({ code: 'notFound', message: 'Not in real library.' });
            }
            if (name === 'renameSpeaker' && request?.target?.meetingId !== REAL_ID) {
              throw new Error('Expected a meeting-scoped rename');
            }
            if (name === 'mergeSpeakers' && request?.meetingId !== REAL_ID) {
              throw new Error('Expected a meeting-scoped merge');
            }
            if (name === 'undo') throw realFailure;
            return answer;
          },
        ),
        on: vi.fn(() => () => undefined),
      } as unknown as Backend;
      const mockCall = vi.spyOn(mock, 'call');
      const backend = createHybridBackend(real, mock);
      const range = { firstWordId: 'word-1', lastWordId: 'word-2' };
      const requests = [
        ['getUndoState', { meetingId: REAL_ID }],
        ['applyCorrection', { meetingId: REAL_ID, range, text: 'edit', remember: false }],
        ['reassignSpeaker', { meetingId: REAL_ID, range, speakerId: 'speaker-1' }],
        ['redo', { meetingId: REAL_ID }],
        ['splitSpeaker', { meetingId: REAL_ID, range, newLabel: 'New speaker' }],
        [
          'answerSpeakerSuggestion',
          {
            meetingId: REAL_ID,
            speakerId: 'speaker-1',
            profileId: 'profile-1',
            accepted: true,
          },
        ],
        ['listSpeakerSuggestions', { meetingId: REAL_ID }],
        ['updateMeeting', { meetingId: REAL_ID, title: 'Updated' }],
        ['retryFinalPass', { meetingId: REAL_ID }],
        ['generateSummary', { meetingId: REAL_ID, length: 'brief' }],
        ['updateSummaryItem', { meetingId: REAL_ID, update: {} }],
        ['getNotesPrompt', { meetingId: REAL_ID }],
        ['setNotesLayout', { meetingId: REAL_ID, layout: { format: 'topics', agenda: '' } }],
        ['saveNotesFile', { meetingId: REAL_ID, revision: 0, part: 1 }],
        ['addChatNotes', { meetingId: REAL_ID, revision: 0, replies: [] }],
        ['getChatNotes', { meetingId: REAL_ID }],
        ['updateNotesDetails', { meetingId: REAL_ID }],
        ['removeChatNote', { meetingId: REAL_ID, noteId: 'note-1' }],
        ['deleteChatNotes', { meetingId: REAL_ID }],
        ['openMeetingFolder', { meetingId: REAL_ID, folder: 'meeting' }],
        ['exportMeeting', { meetingId: REAL_ID }],
      ] as const;

      for (const [name, request] of requests) {
        expect(await backend.call(name, request as never)).toBe(answer);
        expect(real.call).toHaveBeenCalledWith(name, request);
        expect(mockCall).not.toHaveBeenCalledWith(name, request);
      }

      const rename = {
        target: { kind: 'meetingSpeaker' as const, meetingId: REAL_ID, speakerId: 'speaker-1' },
        name: 'Named',
      };
      const merge = { kind: 'meetingSpeakers' as const, meetingId: REAL_ID, from: 'a', into: 'b' };
      expect(await backend.call('renameSpeaker', rename)).toBe(answer);
      expect(await backend.call('mergeSpeakers', merge)).toBe(answer);
      expect(real.call).toHaveBeenCalledWith('renameSpeaker', rename);
      expect(real.call).toHaveBeenCalledWith('mergeSpeakers', merge);
      expect(mockCall).not.toHaveBeenCalledWith('renameSpeaker', rename);
      expect(mockCall).not.toHaveBeenCalledWith('mergeSpeakers', merge);

      await expect(backend.call('undo', { meetingId: REAL_ID })).rejects.toBe(realFailure);
      expect(mockCall).not.toHaveBeenCalledWith('undo', { meetingId: REAL_ID });
    });

    it('keeps sample meeting edits on the mock', async () => {
      const real = realWithMeeting();
      const backend = createHybridBackend(real, mock);
      const [sample] = await mock.call('listMeetings', {});
      const meetingId = sample?.id ?? '';
      await backend.call('getUndoState', { meetingId });
      await backend.call('listSpeakerSuggestions', {});
      expect(real.call).not.toHaveBeenCalledWith('getUndoState', { meetingId });
      expect(real.call).not.toHaveBeenCalledWith('listSpeakerSuggestions', {});
    });

    it('sends all voice-profile calls to the real backend, not the mock', async () => {
      const real = { call: vi.fn(async () => undefined), on: vi.fn() } as unknown as Backend;
      const mockCall = vi.spyOn(mock, 'call');
      const backend = createHybridBackend(real, mock);
      const requests: [string, unknown][] = [
        ['listProfiles', undefined],
        ['getProfileUndoState', undefined],
        ['undoProfileChange', undefined],
        ['redoProfileChange', undefined],
        ['deleteProfile', { profileId: 'profile-1' }],
        ['renameSpeaker', { target: { kind: 'profile', profileId: 'profile-1' }, name: 'New' }],
        ['mergeSpeakers', { kind: 'profiles', from: 'profile-1', into: 'profile-2' }],
      ];
      for (const [name, request] of requests) {
        await (backend.call as (n: string, r?: unknown) => Promise<unknown>)(name, request);
        expect(real.call).toHaveBeenCalledWith(name, request);
        expect(mockCall).not.toHaveBeenCalledWith(name, request);
      }
    });

    it('falls back to the mock for profiles when the library did not open', async () => {
      const real = {
        call: vi.fn(async () => {
          throw new ContractError({ code: 'notImplemented', message: 'No.' });
        }),
        on: vi.fn(),
      } as unknown as Backend;
      const profiles = await createHybridBackend(real, mock).call('listProfiles');
      expect(profiles).toEqual(await mock.call('listProfiles'));
    });

    it('forwards real meeting events and unsubscribes on both sides', () => {
      const listeners = new Map<string, (payload: never) => void>();
      const real = {
        call: vi.fn(),
        on: vi.fn((name: string, listener: (payload: never) => void) => {
          listeners.set(name, listener);
          return () => {
            listeners.delete(name);
          };
        }),
      } as unknown as Backend;
      const backend = createHybridBackend(real, mock);
      const events = [
        'pauseSpansChanged',
        'summaryOutdated',
        'meetingChanged',
        'speakerSuggestion',
        'summaryProgress',
        'exportFinished',
      ] as const;

      for (const name of events) {
        const observer = vi.fn();
        const off = backend.on(name, observer as never);
        expect(real.on).toHaveBeenCalledWith(name, observer);
        listeners.get(name)?.({ meetingId: REAL_ID } as never);
        expect(observer).toHaveBeenCalledTimes(1);
        off();
        expect(listeners.has(name)).toBe(false);
      }
    });

    it('answers for a sample from the mock', async () => {
      const backend = createHybridBackend(realWithMeeting(), mock);
      const [sample] = await mock.call('listMeetings', {});
      const meetingId = sample?.id ?? '';
      expect((await backend.call('getMeeting', { meetingId })).id).toBe(meetingId);
      expect((await backend.call('getSummary', { meetingId })).meetingId).toBe(meetingId);
      const page = await backend.call('getTranscript', { meetingId, offset: 0, limit: 1 });
      expect(page.meetingId).toBe(meetingId);
    });

    it('shows a real meeting its delete failure instead of trying the mock', async () => {
      const backend = createHybridBackend(realWithMeeting(), mock);
      await expect(backend.call('deleteMeeting', { meetingId: REAL_ID })).rejects.toBe(
        deleteFailure,
      );
    });

    it('still deletes a sample on the mock', async () => {
      const backend = createHybridBackend(realWithMeeting(), mock);
      const [sample] = await mock.call('listMeetings', {});
      const result = await backend.call('deleteMeeting', { meetingId: sample?.id ?? '' });
      expect(result.verified).toBe(true);
    });

    it('keeps the samples working when the library did not open', async () => {
      const failing = {
        call: vi.fn(async () => {
          throw new ContractError({ code: 'notImplemented', message: 'No.' });
        }),
        on: vi.fn(),
      } as unknown as Backend;
      const backend = createHybridBackend(failing, mock);
      const samples = await mock.call('listMeetings', {});
      expect(await backend.call('listMeetings', {})).toEqual(samples);
      const meetingId = samples[0]?.id ?? '';
      expect((await backend.call('getMeeting', { meetingId })).id).toBe(meetingId);
      expect((await backend.call('deleteMeeting', { meetingId })).verified).toBe(true);
    });

    it('does not hide a failure reading a real meeting', async () => {
      const broken = {
        call: vi.fn(async (name: string) => {
          if (name === 'getMeeting') {
            throw new ContractError({ code: 'internal', message: 'Something went wrong.' });
          }
          return mock.call('getSettings');
        }),
        on: vi.fn(),
      } as unknown as Backend;
      await expect(
        createHybridBackend(broken, mock).call('getSummary', { meetingId: REAL_ID }),
      ).rejects.toThrow('Something went wrong.');
    });
  });

  it('sends imports and their events to the real backend', async () => {
    const real = await realReturning();
    const backend = createHybridBackend(real, mock);
    await backend.call('pickAudioFile');
    expect(real.call).toHaveBeenCalledWith('pickAudioFile', undefined);
    const request = { fileToken: 'token', buildVoiceProfiles: false };
    await backend.call('importAudioFile', request);
    expect(real.call).toHaveBeenCalledWith('importAudioFile', request);
    backend.on('importFinished', () => undefined);
    expect(real.on).toHaveBeenCalledWith('importFinished', expect.any(Function));
  });

  it('sends the model download calls and progress events to the real backend, not the mock', async () => {
    const real = await realReturning();
    const backend = createHybridBackend(real, mock);
    const startMock = vi.spyOn(mock, 'call');
    await backend.call('startModelDownload');
    await backend.call('cancelModelDownload');
    expect(real.call).toHaveBeenCalledWith('startModelDownload', undefined);
    expect(real.call).toHaveBeenCalledWith('cancelModelDownload', undefined);
    expect(startMock).not.toHaveBeenCalledWith('startModelDownload', undefined);
    expect(startMock).not.toHaveBeenCalledWith('cancelModelDownload', undefined);
    backend.on('modelDownloadProgress', () => undefined);
    expect(real.on).toHaveBeenCalledWith('modelDownloadProgress', expect.any(Function));
  });

  it('routes summary model installation to the real backend', async () => {
    const real = await realReturning();
    const backend = createHybridBackend(real, mock);
    const mockCall = vi.spyOn(mock, 'call');

    await backend.call('installModelUpdate', { role: 'summary' });

    expect(real.call).toHaveBeenCalledWith('installModelUpdate', { role: 'summary' });
    expect(mockCall).not.toHaveBeenCalledWith('installModelUpdate', { role: 'summary' });
  });

  it('falls back to the mock for model downloads when the real backend has no handler', async () => {
    const real = {
      call: vi.fn(async (name: string) => {
        if (name === 'getSettings') return {};
        throw new ContractError({ code: 'notImplemented', message: 'Not available.' });
      }),
      on: vi.fn(),
    } as unknown as Backend;
    const startMock = vi.spyOn(mock, 'call');
    await createHybridBackend(real, mock).call('startModelDownload');
    expect(startMock).toHaveBeenCalledWith('startModelDownload', undefined);
  });

  it('passes a real failure on to the caller', async () => {
    const real = {
      call: vi.fn(async () => {
        throw new ContractError({ code: 'diskFull', message: 'Disk full.' });
      }),
      on: vi.fn(),
    } as unknown as Backend;
    await expect(createHybridBackend(real, mock).call('getSettings')).rejects.toThrow('Disk full.');
  });

  it('refuses to record, and does not simulate it, when the real backend is missing its tools or models', async () => {
    const real = {
      call: vi.fn(async () => {
        throw new ContractError({ code: 'conflict', message: 'Scribe cannot record yet.' });
      }),
      on: vi.fn(),
    } as unknown as Backend;
    const mockCall = vi.spyOn(mock, 'call');
    await expect(createHybridBackend(real, mock).call('startRecording', {})).rejects.toMatchObject({
      code: 'conflict',
      message: 'Scribe cannot record yet.',
    });
    expect(mockCall).not.toHaveBeenCalledWith('startRecording', expect.anything());
  });

  it('with setup blocked: no sample meetings, and the idle snapshot comes from the mock', async () => {
    const real = {
      call: vi.fn(async (name: string) => {
        if (name === 'listMeetings') return [];
        if (name === 'getRecordingSnapshot')
          throw new ContractError({ code: 'conflict', message: 'Scribe cannot record yet.' });
        return {};
      }),
      on: vi.fn(),
    } as unknown as Backend;
    const backend = createHybridBackend(real, mock, { setupBlocked: true });
    expect(await backend.call('listMeetings', {})).toEqual([]);
    expect((await backend.call('getRecordingSnapshot')).state.status).toBe('idle');
    // Unblocked, the same real conflict is not swallowed.
    await expect(createHybridBackend(real, mock).call('getRecordingSnapshot')).rejects.toThrow(
      'cannot record yet',
    );
  });
});
