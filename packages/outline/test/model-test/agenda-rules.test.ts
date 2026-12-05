import { describe, expect, it } from 'vitest';
import {
  agendaItems,
  classifySentence,
  findCandidates,
  scoreRules,
} from '../../eval/model-test/agenda-rules.js';
import { synthMeeting } from '../../eval/model-test/agenda-synth.js';

// Hand-written sentences that do not come from the invented-meeting templates.
const CASES: [string, string | null][] = [
  ['We decided to move the launch to the spring.', 'decision'],
  ['After some debate everyone agreed on the smaller venue.', 'decision'],
  ["Right, let's go with the second option.", 'decision'],
  ['The team approved the revised plan this morning.', 'decision'],
  ['We decided not to renew the contract.', 'decision'],
  ['Maybe we should switch vendors next year.', null],
  ['I suggest we go with the cheaper one.', null],
  ['What if we decided to wait a month?', null],
  ["We haven't decided who will lead it.", null],
  ['We did not agree on the budget yet.', null],
  ['Should we approve the new hire?', null],
  ['If we agreed to that, costs would double.', null],
  ['Priya will send the draft to legal by Friday.', 'action'],
  ["I'll circulate the notes after the call.", 'action'],
  ['Maybe Priya will send the draft.', null],
  ['Who will review the vendor proposals?', 'question'],
  ['Does anyone have any questions about this?', null],
  ['Could you repeat that last part?', null],
  ['The beta goes live on March 14th.', 'date'],
  ['The supplier might not deliver in time.', 'caveat'],
  ['Thanks everyone, that was useful.', null],
];

describe('rules-only note finder', () => {
  it.each(CASES)('classifies %j as %j', (sentence, kind) => {
    expect(classifySentence(sentence)).toBe(kind);
  });

  it('only ever returns a verbatim sentence from its cited line', () => {
    for (const seed of [1, 2, 3]) {
      const m = synthMeeting(seed);
      for (const c of findCandidates(m.lines, { agenda: m.agenda })) {
        expect(c.cite).not.toBeNull();
        expect(c.cite!.from).toBe(c.cite!.to);
        expect(m.lines[c.cite!.from - 1]!.text).toContain(c.text);
      }
    }
  });

  it('files a candidate under the matching agenda item and takes the owner from the speaker', () => {
    const lines = [
      { speaker: 'Ana', text: 'Next, the vendor contract.' },
      { speaker: 'Ben', text: "I'll send the contract to legal." },
    ];
    const [c] = findCandidates(lines, { agenda: '1. Hiring\n2. Vendor contract' });
    expect(c).toMatchObject({ kind: 'action', topic: 'o2', owner: 'Ben' });
    expect(agendaItems('1. Hiring\n- Vendor contract')).toEqual([
      { id: 'o1', title: 'Hiring' },
      { id: 'o2', title: 'Vendor contract' },
    ]);
  });

  it('scores line, kind and value one-to-one, and counts the rest as unmatched', () => {
    const m = synthMeeting(7);
    const found = findCandidates(m.lines, { agenda: m.agenda });
    const once = scoreRules(m, found);
    const doubled = scoreRules(m, [...found, ...found]);
    expect(doubled.found).toEqual(once.found);
    expect(scoreRules(m, []).found).toEqual({});
  });
});
