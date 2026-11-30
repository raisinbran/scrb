import { describe, expect, it } from 'vitest';
import { extractItems } from '../src/index.js';
import { applyPrecision, refilterExtraction } from '../src/precision.js';
import type { ActionItem, DecisionItem, Extraction, ImpactItem } from '../src/types.js';
import { diagnose } from '../eval/diagnose.js';
import { respond, ScriptedLlm, transcript } from './helpers.js';

const base = {
  id: '',
  evidence: { lineIndex: 2, timestampSec: 30 },
  alsoAt: [],
  flags: [],
  pass: 'primary',
};
const decision = (
  text: string,
  status: DecisionItem['status'],
  flags: DecisionItem['flags'] = [],
): DecisionItem => ({
  ...base,
  kind: 'decision',
  text,
  status,
  impactArea: 'Cost',
  flags,
});
const action = (text: string, status: ActionItem['status']): ActionItem => ({
  ...base,
  kind: 'action',
  text,
  owner: 'B',
  deadline: 'Friday',
  status,
});

describe('applyPrecision', () => {
  const decisions = [
    decision('Use plastic', 'Decided'),
    decision('Maybe a larger screen', 'Proposed'),
    decision('Colour still open', 'Unresolved'),
    decision('Rubber buttons likely', 'Tentatively agreed'),
  ];

  it('keeps everything when no option is set', () => {
    expect(applyPrecision(decisions, {}).kept).toHaveLength(4);
  });

  it('settledOnly cuts proposed and unresolved decisions, keeps decided and tentatively agreed', () => {
    const { kept, cut } = applyPrecision(decisions, { settledOnly: true });
    expect(kept.map((d) => d.status)).toEqual(['Decided', 'Tentatively agreed']);
    expect(cut.map((c) => c.reason)).toEqual([
      'not settled (Proposed)',
      'not settled (Unresolved)',
    ]);
  });

  it('settledOnly keeps agreed actions only', () => {
    const actions = [
      action('Send quote', 'Agreed'),
      action('Look at costs', 'Proposed'),
      action('Call supplier', 'Unconfirmed'),
    ];
    expect(applyPrecision(actions, { settledOnly: true }).kept.map((a) => a.text)).toEqual([
      'Send quote',
    ]);
  });

  it('dropWeakEvidence cuts only flagged items; a repaired timestamp is not weak', () => {
    const items = [
      decision('Weak', 'Decided', ['weak_evidence']),
      decision('Repaired', 'Decided', ['timestamp_repaired']),
    ];
    expect(applyPrecision(items, { dropWeakEvidence: true }).kept.map((d) => d.text)).toEqual([
      'Repaired',
    ]);
  });

  it('never cuts impacts or open questions', () => {
    const impact: ImpactItem = {
      ...base,
      kind: 'impact',
      text: 'Cost up',
      impactArea: 'Cost',
      basis: 'Inferred',
      flags: ['weak_evidence'],
    };
    expect(
      applyPrecision([impact], { settledOnly: true, dropWeakEvidence: true }).kept,
    ).toHaveLength(1);
  });
});

describe('extractItems with the precision option', () => {
  const answer = {
    gist: 'g',
    action_items: [
      {
        text: 'Send the new quote to finance',
        owner: 'B',
        deadline: 'Friday',
        status: 'agreed',
        timestamp: '30:00',
        quote: 'send the new quote to finance',
      },
      {
        text: 'Approve the tooling cost',
        owner: 'A',
        deadline: 'Friday',
        status: 'proposed',
        timestamp: '30:10',
        quote: 'approves the extra tooling cost',
      },
    ],
    decisions: [
      {
        text: 'Use a plastic case instead of aluminium',
        status: 'decided',
        impact_area: 'cost',
        timestamp: '00:30',
        quote: 'drop the aluminium case',
      },
      {
        text: 'Maybe revisit the battery supplier',
        status: 'proposed',
        impact_area: 'cost',
        timestamp: '00:20',
        quote: 'raised the battery price',
      },
    ],
    impacts: [],
    open_questions: [],
  };

  it('is unchanged by default', async () => {
    const result = await extractItems(transcript, new ScriptedLlm([respond(answer)]), {
      coverageChars: 0,
    });
    expect(result.actions).toHaveLength(2);
    expect(result.decisions).toHaveLength(2);
    expect(result.rejected).toEqual([]);
  });

  it('settledOnly drops the unsettled items, and records each as rejected with its reason', async () => {
    const result = await extractItems(transcript, new ScriptedLlm([respond(answer)]), {
      coverageChars: 0,
      precision: { settledOnly: true },
    });
    expect(result.actions.map((a) => a.text)).toEqual(['Send the new quote to finance']);
    expect(result.decisions.map((d) => d.text)).toEqual([
      'Use a plastic case instead of aluminium',
    ]);
    expect(result.rejected).toEqual([
      expect.objectContaining({
        kind: 'action',
        text: 'Approve the tooling cost',
        pass: 'primary',
        reason: 'precision filter: not settled (Proposed)',
      }),
      expect.objectContaining({
        kind: 'decision',
        text: 'Maybe revisit the battery supplier',
        pass: 'primary',
        reason: 'precision filter: not settled (Proposed)',
      }),
    ]);
  });
});

describe('diagnose', () => {
  it('counts groups and reference matches without text', () => {
    const extraction = {
      actions: [action('Send quote finance', 'Agreed')],
      decisions: [
        decision('Use plastic case', 'Decided'),
        decision('Use plastic case again', 'Proposed'),
      ],
    } as never;
    const tally = diagnose(extraction, ['use plastic case']);
    expect(tally.get('all actions and decisions')).toEqual({ items: 3, matched: 2 });
    expect(tally.get('decision / status Proposed')).toEqual({ items: 1, matched: 1 });
    expect(tally.get('decision / lookalike of an earlier item (jaccard >= 0.4)')?.items).toBe(1);
  });
});

describe('refilterExtraction', () => {
  const extraction = (): Extraction => ({
    sourceHash: 'h',
    actions: [{ ...action('Send quote', 'Agreed'), id: 'action-2' }],
    decisions: [
      {
        ...decision('Use plastic', 'Decided', ['conflict']),
        id: 'decision-1',
        evidence: { lineIndex: 1, timestampSec: 20 },
      },
      {
        ...decision('Not use plastic', 'Proposed', ['conflict']),
        id: 'decision-3',
        evidence: { lineIndex: 3, timestampSec: 40 },
      },
    ],
    impacts: [],
    openQuestions: [],
    gists: [],
    rejected: [],
    warnings: [],
    stats: {
      sections: 1,
      requests: 1,
      retries: 0,
      splits: 0,
      promptTokens: 0,
      completionTokens: 0,
    },
  });

  it('is a no-op with no options', () => {
    const out = refilterExtraction(extraction(), {});
    expect(out.actions).toHaveLength(1);
    expect(out.decisions).toHaveLength(2);
    expect(out.rejected).toEqual([]);
  });

  it('records cuts, clears a conflict flag whose partner was cut, and renumbers ids', () => {
    const out = refilterExtraction(extraction(), { settledOnly: true });
    expect(out.decisions.map((d) => d.text)).toEqual(['Use plastic']);
    expect(out.decisions[0]!.flags).toEqual([]);
    expect(out.rejected).toEqual([
      expect.objectContaining({ kind: 'decision', text: 'Not use plastic', timestamp: '00:40' }),
    ]);
    expect([out.decisions[0]!.id, out.actions[0]!.id]).toEqual(['decision-1', 'action-2']);
  });

  it('dropWeakEvidence works end to end', () => {
    const e = extraction();
    e.decisions[0]!.flags = ['weak_evidence'];
    expect(refilterExtraction(e, { dropWeakEvidence: true }).rejected[0]).toMatchObject({
      reason: 'precision filter: weak evidence',
    });
  });
});
