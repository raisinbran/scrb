import { describe, expect, it } from 'vitest';
import { extractItems } from '../src/index.js';
import { applyPrecision } from '../src/precision.js';
import type { ActionItem, DecisionItem, ImpactItem } from '../src/types.js';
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
    expect(result.rejected.map((r) => r.reason)).toEqual(
      expect.arrayContaining(['precision filter: not settled (Proposed)']),
    );
    expect(result.rejected).toHaveLength(2);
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
