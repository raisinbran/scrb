import { describe, expect, it } from 'vitest';
import { cleanClaim, containment, usableClaim } from '../../eval/model-test/agenda-hygiene.js';
import { generateTwoPass } from '../../eval/model-test/agenda-twopass.js';
import type { AgendaMeeting } from '../../eval/model-test/agenda.js';
import type { Backend } from '../../eval/model-test/backend.js';
import { CANDIDATE_SYSTEM, GROUNDING_SYSTEM } from '../../eval/model-test/prompts.js';

describe('claim clean-up', () => {
  it('always strips copied line markers and keeps every other word by default', () => {
    expect(cleanClaim('[L448] Okay so we are going with a regular chip [L449]')).toBe(
      'Okay so we are going with a regular chip',
    );
    expect(cleanClaim('The budget is $12,000')).toBe('The budget is $12,000');
    expect(cleanClaim('Right, left and center buttons use rubber')).toBe(
      'Right, left and center buttons use rubber',
    );
  });

  it('strips unambiguous leading filler only when asked, and never a word that carries meaning', () => {
    const f = { filler: true };
    expect(cleanClaim('[L448] Okay so we are going with a regular chip [L449]', f)).toBe(
      'we are going with a regular chip',
    );
    expect(cleanClaim('Yeah yeah okay, the case will be flat on top', f)).toBe(
      'the case will be flat on top',
    );
    // the enumeration case: removing "Right," would drop one of three buttons
    expect(cleanClaim('Right, left and center buttons use rubber', f)).toBe(
      'Right, left and center buttons use rubber',
    );
    expect(cleanClaim('Right-hand control sits on the side of the case', f)).toBe(
      'Right-hand control sits on the side of the case',
    );
    expect(cleanClaim('Right now the team uses a simple battery', f)).toBe(
      'Right now the team uses a simple battery',
    );
    expect(cleanClaim('Well, the case will be curved on one side', f)).toBe(
      'Well, the case will be curved on one side',
    );
  });

  it('rejects short, stuttering, sign-off and content-poor claims', () => {
    expect(usableClaim('five for price Five')).toMatchObject({ ok: false, reason: 'short' });
    expect(usableClaim('you you agree that it works now')).toMatchObject({
      ok: false,
      reason: 'stutter',
    });
    expect(usableClaim("That's the end of the meeting for today")).toMatchObject({
      ok: false,
      reason: 'boilerplate',
    });
    expect(usableClaim('it is what it is and so on')).toMatchObject({
      ok: false,
      reason: 'few-content-words',
    });
    expect(usableClaim('The team will use a regular chip in the remote')).toEqual({ ok: true });
  });

  it('measures containment of the claim in a longer reference, one way only', () => {
    const ref =
      'so we thought about the double curved case and the kinetic battery and in the end everyone said take away the LCD display';
    expect(containment('take away the LCD display', ref)).toBe(1);
    expect(containment('add a speech recogniser to the remote', ref)).toBeLessThan(0.3);
    expect(containment('', ref)).toBe(0);
  });
});

const M: AgendaMeeting = {
  agenda: '1. Design',
  outline: [],
  reference: [],
  lines: [
    { speaker: 'A', text: 'so we want a double curved case for the remote' },
    { speaker: 'B', text: 'yeah okay' },
  ],
  facts: [],
};

describe('hygiene in the two-pass run', () => {
  const backend = (text: string): Backend => ({
    id: 'h',
    complete: async (req) =>
      JSON.stringify(
        req.system === CANDIDATE_SYSTEM
          ? { spans: [{ lines: 'L1' }, { lines: 'L2' }] }
          : req.system === GROUNDING_SYSTEM
            ? {
                checks: JSON.parse(req.user.slice(req.user.lastIndexOf('\n') + 1)).map(
                  ({ id }: { id: number }) => ({ id, supported: true }),
                ),
              }
            : {
                facts: [
                  { span: 'L1', topic: 'o1', kind: 'decision', text },
                  { span: 'L2', topic: 'o1', kind: 'decision', text: 'yeah okay' },
                ],
              },
      ),
  });

  it('always strips markers; drops unusable claims only when hygiene is on', async () => {
    const text = '[L1] we want a double curved case for the remote';
    const off = await generateTwoPass(M, backend(text));
    expect(off.hygieneDropped).toBe(0);
    expect(off.facts.map((f) => f.text)).not.toContain(text);
    expect(off.facts[0]!.text).not.toMatch(/\[L\d+\]/);
    const on = await generateTwoPass(M, backend(text), { hygiene: true });
    expect(on.hygieneDropped).toBe(1);
    expect(on.facts.map((f) => f.text)).toEqual(['we want a double curved case for the remote']);
  });
});
