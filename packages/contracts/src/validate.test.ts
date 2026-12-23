import { describe, expect, it } from 'vitest';
import { CALL_NAMES, EVENT_NAMES, MAX_TRANSCRIPT_PAGE, isValidRequest } from './index.ts';

const page = (offset: unknown, limit: unknown) => ({ meetingId: 'm-1', offset, limit });

describe('isValidRequest', () => {
  it('exports the confirmed pause event on the shared allowlist', () => {
    expect(EVENT_NAMES).toContain('pauseSpansChanged');
  });

  it('has a check for every call', () => {
    for (const name of CALL_NAMES) expect(() => isValidRequest(name, {})).not.toThrow();
  });

  it('validates retry and undo state requests and allowlists both calls', () => {
    for (const name of ['getUndoState', 'retryFinalPass', 'cancelSummary'] as const) {
      expect(isValidRequest(name, { meetingId: 'm-1' })).toBe(true);
      expect(isValidRequest(name, { meetingId: '../secret' })).toBe(false);
      expect(isValidRequest(name, { meetingId: 'm-1', path: '/tmp' })).toBe(false);
      expect(CALL_NAMES).toContain(name);
    }
  });

  it('accepts deleteMeeting with an optional learned-data flag only as a boolean', () => {
    expect(isValidRequest('deleteMeeting', { meetingId: 'm-1' })).toBe(true);
    expect(isValidRequest('deleteMeeting', { meetingId: 'm-1', removeLearnedData: true })).toBe(
      true,
    );
    expect(isValidRequest('deleteMeeting', { meetingId: 'm-1', removeLearnedData: 'yes' })).toBe(
      false,
    );
    expect(isValidRequest('deleteMeeting', { meetingId: 'm-1', extra: true })).toBe(false);
  });

  it('validates in-memory import listing with no arguments', () => {
    expect(isValidRequest('listImports', undefined)).toBe(true);
    expect(isValidRequest('listImports', { token: 'private' })).toBe(false);
    expect(CALL_NAMES).toContain('listImports');
  });

  it('accepts no request for a call that takes none', () => {
    expect(isValidRequest('getSettings', undefined)).toBe(true);
    expect(isValidRequest('getSettings', { extra: true })).toBe(false);
  });

  it('bounds transcript pages', () => {
    expect(isValidRequest('getTranscript', page(0, MAX_TRANSCRIPT_PAGE))).toBe(true);
    expect(isValidRequest('getTranscript', page(0, MAX_TRANSCRIPT_PAGE + 1))).toBe(false);
    expect(isValidRequest('getTranscript', page(-1, 10))).toBe(false);
    expect(isValidRequest('getTranscript', page(0, 0))).toBe(false);
    expect(isValidRequest('getTranscript', page(1.5, 10))).toBe(false);
    expect(isValidRequest('getTranscript', page('0', 10))).toBe(false);
    expect(isValidRequest('getTranscript', page(Number.NaN, 10))).toBe(false);
  });

  it('refuses unknown keys and inherited names', () => {
    expect(isValidRequest('getMeeting', { meetingId: 'm-1', path: '/etc' })).toBe(false);
    expect(isValidRequest('getMeeting', JSON.parse('{"meetingId":"m","__proto__":{}}'))).toBe(
      false,
    );
    expect(isValidRequest('getMeeting', ['m-1'])).toBe(false);
    expect(isValidRequest('getMeeting', null)).toBe(false);
  });

  it('refuses ids that could be paths', () => {
    expect(isValidRequest('getMeeting', { meetingId: '../../secrets' })).toBe(false);
    expect(isValidRequest('getMeeting', { meetingId: '' })).toBe(false);
    expect(isValidRequest('getMeeting', { meetingId: 'a'.repeat(129) })).toBe(false);
  });

  it('accepts generated live word IDs in word ranges without relaxing other ID checks', () => {
    const wordId = 'a'.repeat(139);
    const range = { firstWordId: wordId, lastWordId: wordId };
    expect(
      isValidRequest('applyCorrection', {
        meetingId: 'm-1',
        range,
        text: 'Alstom',
        remember: false,
      }),
    ).toBe(true);
    const base = { meetingId: 'm-1', range, text: 'Alstom', remember: false };
    expect(isValidRequest('applyCorrection', { ...base, applyToAll: true })).toBe(true);
    expect(isValidRequest('applyCorrection', { ...base, applyToAll: 'yes' })).toBe(false);
    expect(
      isValidRequest('reassignSpeaker', { meetingId: 'm-1', range, speakerId: 'speaker-1' }),
    ).toBe(true);
    expect(isValidRequest('splitSpeaker', { meetingId: 'm-1', range, newLabel: 'Guest' })).toBe(
      true,
    );

    for (const invalidWordId of ['a'.repeat(140), `${'a'.repeat(138)}/`]) {
      const invalidRange = { firstWordId: invalidWordId, lastWordId: invalidWordId };
      expect(
        isValidRequest('applyCorrection', {
          meetingId: 'm-1',
          range: invalidRange,
          text: 'Alstom',
          remember: false,
        }),
      ).toBe(false);
      expect(
        isValidRequest('reassignSpeaker', {
          meetingId: 'm-1',
          range: invalidRange,
          speakerId: 'speaker-1',
        }),
      ).toBe(false);
      expect(
        isValidRequest('splitSpeaker', {
          meetingId: 'm-1',
          range: invalidRange,
          newLabel: 'Guest',
        }),
      ).toBe(false);
    }
    expect(
      isValidRequest('applyCorrection', {
        meetingId: 'm-'.concat('a'.repeat(127)),
        range,
        text: 'Alstom',
        remember: false,
      }),
    ).toBe(false);
  });

  it('validates speaker suggestion queries without allowing filesystem keys', () => {
    expect(isValidRequest('listSpeakerSuggestions', {})).toBe(true);
    expect(isValidRequest('listSpeakerSuggestions', { meetingId: 'm-1' })).toBe(true);
    expect(isValidRequest('listSpeakerSuggestions', { meetingId: '../private' })).toBe(false);
    expect(isValidRequest('listSpeakerSuggestions', { path: '/tmp' })).toBe(false);
  });

  it('allows profile history calls without any payload', () => {
    for (const name of ['getProfileUndoState', 'undoProfileChange', 'redoProfileChange'] as const) {
      expect(isValidRequest(name, undefined)).toBe(true);
      expect(isValidRequest(name, { profileId: 'p1' })).toBe(false);
      expect(CALL_NAMES).toContain(name);
    }
  });

  it('reveals an export by id only and keeps paths out of exportMeeting', () => {
    expect(CALL_NAMES).toContain('revealExport');
    expect(isValidRequest('revealExport', { exportId: 'export-1' })).toBe(true);
    expect(isValidRequest('revealExport', { path: '/tmp/a.docx' })).toBe(false);
    expect(isValidRequest('revealExport', { exportId: 'export-1', path: '/tmp/a' })).toBe(false);
    expect(isValidRequest('revealExport', undefined)).toBe(false);
    const request = {
      meetingId: 'm-1',
      content: 'transcript',
      format: 'docx',
      transcript: {
        title: true,
        date: true,
        duration: true,
        speakerNames: true,
        timestamps: true,
        showCorrections: false,
      },
      summary: { length: 'brief', openQuestions: true, sourceTimestamps: true },
    };
    expect(isValidRequest('exportMeeting', request)).toBe(true);
    expect(isValidRequest('exportMeeting', { ...request, path: '/tmp/x.docx' })).toBe(false);
  });

  it('takes only a profile id for profile clips', () => {
    expect(isValidRequest('getProfileClips', { profileId: 'p-1' })).toBe(true);
    expect(isValidRequest('getProfileClips', { profileId: '../x' })).toBe(false);
    expect(isValidRequest('getProfileClips', { profileId: 'p-1', path: '/tmp' })).toBe(false);
    expect(isValidRequest('getProfileClips', {})).toBe(false);
  });

  it('checks unions by kind', () => {
    const profile = { target: { kind: 'profile', profileId: 'p-1' }, name: 'Ana' };
    expect(isValidRequest('renameSpeaker', profile)).toBe(true);
    const wrong = { target: { kind: 'profile', meetingId: 'm-1', speakerId: 's' }, name: 'Ana' };
    expect(isValidRequest('renameSpeaker', wrong)).toBe(false);
  });

  it('checks partial settings against allowed values', () => {
    expect(isValidRequest('updateSettings', { audio: { echoCancellation: true } })).toBe(true);
    expect(isValidRequest('updateSettings', { theme: 'neon' })).toBe(false);
    for (const period of ['15d', '30d', '60d', '90d', '180d', '1y', 'never'])
      expect(isValidRequest('updateSettings', { autoDelete: { period } }), period).toBe(true);
    for (const period of ['7d', '45d', '2y', ''])
      expect(isValidRequest('updateSettings', { autoDelete: { period } }), period).toBe(false);
    expect(isValidRequest('updateSettings', { audio: { inputSensitivityDb: 'auto' } })).toBe(true);
    expect(isValidRequest('updateSettings', { audio: { inputSensitivityDb: 5 } })).toBe(false);
  });

  it('allows only a no-argument privacy jurisdictions lookup', () => {
    expect(CALL_NAMES).toContain('getPrivacyJurisdictions');
    expect(isValidRequest('getPrivacyJurisdictions', undefined)).toBe(true);
    expect(isValidRequest('getPrivacyJurisdictions', { path: '/private' })).toBe(false);
  });

  it('validates vocabulary suggestion calls', () => {
    expect(isValidRequest('listVocabularySuggestions', undefined)).toBe(true);
    expect(isValidRequest('listVocabularySuggestions', { id: 'a' })).toBe(false);
    expect(isValidRequest('answerVocabularySuggestion', { id: 'abc-1', accepted: true })).toBe(
      true,
    );
    expect(isValidRequest('answerVocabularySuggestion', { id: 'abc-1', accepted: false })).toBe(
      true,
    );
    expect(isValidRequest('answerVocabularySuggestion', { id: '', accepted: true })).toBe(false);
    expect(isValidRequest('answerVocabularySuggestion', { id: '../x', accepted: true })).toBe(
      false,
    );
    expect(isValidRequest('answerVocabularySuggestion', { id: 'a', accepted: 'yes' })).toBe(false);
    expect(isValidRequest('answerVocabularySuggestion', { id: 'a' })).toBe(false);
    expect(
      isValidRequest('answerVocabularySuggestion', { id: 'a', accepted: true, term: 'x' }),
    ).toBe(false);
    expect(CALL_NAMES).toContain('listVocabularySuggestions');
    expect(CALL_NAMES).toContain('answerVocabularySuggestion');
  });

  it('vocabulary history calls have no writable request parameters', () => {
    for (const call of ['getVocabularyUndoState', 'undoVocabulary', 'redoVocabulary'] as const) {
      expect(isValidRequest(call, undefined)).toBe(true);
      expect(isValidRequest(call, { otherTermId: 'secret' })).toBe(false);
      expect(CALL_NAMES).toContain(call);
    }
  });

  it('shares the exact meeting-filter check between list and search', () => {
    for (const filter of [
      { origin: 'recorded', from: '2026-10-01', to: '2026-11-01' },
      { origin: 'imported' },
    ]) {
      expect(isValidRequest('listMeetings', { filter })).toBe(true);
      expect(isValidRequest('searchMeetings', { query: 'invented', filter })).toBe(true);
    }
    const invalid = { origin: 'other', from: 'yesterday' };
    expect(isValidRequest('listMeetings', { filter: invalid })).toBe(false);
    expect(isValidRequest('searchMeetings', { query: 'invented', filter: invalid })).toBe(false);
    expect(
      isValidRequest('searchMeetings', { query: 'invented', filter: { path: '/secret' } }),
    ).toBe(false);
  });

  it('checks date formats', () => {
    const ok = { filter: { from: '2026-10-01', to: '2026-10-30T12:00:00Z' } };
    expect(isValidRequest('listMeetings', ok)).toBe(true);
    expect(isValidRequest('listMeetings', { filter: { from: 'last week' } })).toBe(false);
  });

  it('summary additions cannot submit an id or trusted evidence', () => {
    const request = (update: object) => ({ meetingId: 'm-1', update });
    const action = {
      action: 'Invented task',
      owner: null,
      ownerUnconfirmed: false,
      deadline: null,
      deadlineUnconfirmed: false,
      status: 'proposed',
      sourceMs: 0,
    };
    expect(
      isValidRequest(
        'updateSummaryItem',
        request({
          kind: 'add',
          collection: 'actionItems',
          item: action,
        }),
      ),
    ).toBe(true);
    expect(
      isValidRequest(
        'updateSummaryItem',
        request({
          kind: 'add',
          collection: 'actionItems',
          item: { ...action, id: 'spoof' },
        }),
      ),
    ).toBe(false);
    expect(
      isValidRequest(
        'updateSummaryItem',
        request({
          kind: 'add',
          collection: 'actionItems',
          item: { ...action, edited: false },
        }),
      ),
    ).toBe(false);
    expect(
      isValidRequest(
        'updateSummaryItem',
        request({
          kind: 'add',
          collection: 'openQuestions',
          item: { question: 'Invented?', sourceMs: 0 },
        }),
      ),
    ).toBe(true);
    expect(
      isValidRequest(
        'updateSummaryItem',
        request({
          kind: 'remove',
          collection: 'decisions',
          itemId: 'd1',
        }),
      ),
    ).toBe(true);
  });

  it('accepts each summary item kind', () => {
    const evidence = { alsoAtMs: [], needsReview: false, edited: true };
    const action = {
      id: 'a-1',
      action: 'Send it',
      owner: null,
      ownerUnconfirmed: true,
      deadline: null,
      deadlineUnconfirmed: false,
      status: 'agreed',
      sourceMs: 0,
      ...evidence,
    };
    const request = (kind: string, item: object) => ({
      meetingId: 'm-1',
      update: { kind, item },
    });
    expect(isValidRequest('updateSummaryItem', request('actionItem', action))).toBe(true);
    expect(isValidRequest('updateSummaryItem', request('decision', action))).toBe(false);
    expect(
      isValidRequest(
        'updateSummaryItem',
        request('openQuestion', { id: 'q', question: 'Why?', sourceMs: null, ...evidence }),
      ),
    ).toBe(true);
  });

  it('accepts playback rates from 0.25 to 2 and refuses the rest', () => {
    const request = (rate: number) => isValidRequest('setPlaybackRate', { meetingId: 'one', rate });
    for (const rate of [0.25, 1, 2]) expect(request(rate)).toBe(true);
    for (const rate of [0.24, 2.01, Number.NaN, Infinity]) expect(request(rate)).toBe(false);
  });

  it('checks the notes format, agenda and details', () => {
    const layout = (value: unknown) =>
      isValidRequest('setNotesLayout', { meetingId: 'one', layout: value });
    expect(layout({ format: 'minutes', agenda: '1. Budget' })).toBe(true);
    expect(layout({ format: 'poem', agenda: '' })).toBe(false);
    expect(layout({ format: 'topics', agenda: 'x'.repeat(20_001) })).toBe(false);
    const person = { name: 'Ana', initials: 'AN', representing: '', email: '', present: true };
    const details = (attendees: unknown[]) =>
      isValidRequest('updateNotesDetails', {
        meetingId: 'one',
        details: { location: '', facilitator: '', noteTaker: '', attendees },
      });
    expect(details([person])).toBe(true);
    expect(details([{ ...person, present: 'yes' }])).toBe(false);
  });

  it('checks what a picked document is for', () => {
    expect(isValidRequest('pickNotesDocument', { purpose: 'agenda' })).toBe(true);
    expect(isValidRequest('pickNotesDocument', { purpose: 'notes' })).toBe(false);
  });

  it('caps the size and number of replies', () => {
    const request = (replies: unknown) =>
      isValidRequest('addChatNotes', { meetingId: 'one', revision: 3, replies });
    expect(request(['{"claims":[]}', ''])).toBe(true);
    expect(request(['x'.repeat(100_001)])).toBe(false);
    expect(request(Array(101).fill(''))).toBe(false);
    expect(request('text')).toBe(false);
  });
});
