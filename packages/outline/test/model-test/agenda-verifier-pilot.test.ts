import { describe, expect, it } from 'vitest';
import type { Backend } from '../../eval/model-test/backend.js';
import { runPilot, verify } from '../../eval/model-test/agenda-verifier-pilot.js';
import { LABELLED } from '../../eval/model-test/agenda-verifier-set.js';

const say = (v: unknown): Backend => ({
  id: 't',
  complete: async () => (typeof v === 'string' ? v : JSON.stringify(v)),
});

describe('verifier pilot harness', () => {
  it('keeps only an explicit yes and fails closed on anything else', async () => {
    expect(await verify(say({ verdict: 'yes' }), 'decision', [], 'x')).toBe('yes');
    expect(await verify(say({ verdict: 'uncertain' }), 'decision', [], 'x')).toBe('uncertain');
    expect(await verify(say({ verdict: 'maybe' }), 'decision', [], 'x')).toBe('error');
    expect(await verify(say('not json'), 'decision', [], 'x')).toBe('error');
    const boom: Backend = { id: 'b', complete: async () => Promise.reject(new Error('down')) };
    expect(await verify(boom, 'action', [], 'x')).toBe('error');
  });

  it('counts true and false items separately; a yes-man keeps every false item, a no-man loses every true one', async () => {
    const yes = await runPilot(say({ verdict: 'yes' }), [201]);
    expect(yes.labelled.falseKept).toBe(yes.labelled.falseTotal);
    expect(yes.labelled.trueKept).toBe(yes.labelled.trueTotal);
    expect(yes.invented.foundAfter).toBe(yes.invented.foundBefore);
    const no = await runPilot(say({ verdict: 'no' }), [201]);
    expect(no.labelled.falseKept).toBe(0);
    expect(no.labelled.trueKept).toBe(0);
    expect(no.invented.foundAfter).toBe(0);
  });

  it('has a balanced labelled set', () => {
    expect(LABELLED.filter((s) => s.truth).length).toBeGreaterThanOrEqual(10);
    expect(LABELLED.filter((s) => !s.truth).length).toBeGreaterThanOrEqual(15);
  });
});
