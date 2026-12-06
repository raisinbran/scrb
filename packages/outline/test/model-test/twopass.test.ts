import { describe, expect, it } from 'vitest';
import type { AgendaMeeting } from '../../eval/model-test/agenda.js';
import { existsSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  assertOutsideGit,
  candidateWindows,
  checkTextOptIn,
  decisionDiag,
  diagnose,
  groundFacts,
  generateTwoPass,
  parseSpans,
  safeWriteFile,
  textAllowedFor,
} from '../../eval/model-test/agenda-twopass.js';
import { synthMeeting } from '../../eval/model-test/agenda-synth.js';
import type { Backend } from '../../eval/model-test/backend.js';
import {
  CANDIDATE_SYSTEM,
  GROUNDING_SYSTEM,
  twoPassPromptHash,
} from '../../eval/model-test/prompts.js';

const M: AgendaMeeting = {
  agenda: '1. Budget\n2. Hiring',
  outline: [],
  reference: [],
  lines: [
    { speaker: 'A', text: 'Thanks for joining everyone.' },
    { speaker: 'B', text: 'The launch budget is $12,000.' },
    { speaker: 'A', text: 'Actually we agreed to cut marketing to $4,000.' },
    { speaker: 'C', text: 'We decided not to hire a designer this quarter.' },
  ],
  facts: [
    { topic: 'o1', kind: 'info', text: 'Launch budget is $12,000', value: '$12,000', line: 2 },
    { topic: 'o1', kind: 'decision', text: 'Marketing cut to $4,000', value: '$4,000', line: 3 },
    { topic: 'o2', kind: 'decision', text: 'No designer hired this quarter', line: 4 },
  ],
};

const scripted = (spans: string[], facts: unknown[]): Backend => ({
  id: 's',
  complete: async (req) =>
    JSON.stringify(
      req.system === CANDIDATE_SYSTEM
        ? { spans: spans.map((lines) => ({ lines })) }
        : req.system === GROUNDING_SYSTEM
          ? {
              checks: JSON.parse(req.user.slice(req.user.lastIndexOf('\n') + 1)).map(
                ({ id }: { id: number }) => ({ id, supported: true }),
              ),
            }
          : {
              facts: (facts as { id: number }[]).map(({ id, ...f }) => ({
                ...f,
                span: spans[id - 1],
              })),
            },
    ),
});

describe('text output guard', () => {
  it('refuses a missing path and a path inside a git checkout, and allows a temporary folder', () => {
    expect(() => assertOutsideGit(undefined)).toThrow();
    expect(() => assertOutsideGit(join(process.cwd(), 'out.json'))).toThrow(/git checkout/);
    expect(() => assertOutsideGit(join(tmpdir(), 'ami-out', 'x.json'))).not.toThrow();
  });
  it('follows a symlink: a path outside the checkout that links into it is refused', () => {
    const link = join(mkdtempSync(join(tmpdir(), 'ami-link-')), 'into-repo');
    symlinkSync(process.cwd(), link);
    expect(() => assertOutsideGit(join(link, 'sub', 'out.json'))).toThrow(/git checkout/);
  });
  it('safeWriteFile refuses a link at the output file, dangling or not, and never writes through it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ami-leaf-'));
    const target = join(process.cwd(), 'leaf-target-should-not-exist.json');
    const dangling = join(dir, 'dangling.json');
    symlinkSync(target, dangling);
    expect(() => safeWriteFile(dangling, 'x')).toThrow(/E_OUT_NOT_PLAIN_FILE/);
    expect(existsSync(target)).toBe(false);
    const real = join(process.cwd(), 'package.json');
    const live = join(dir, 'live.json');
    symlinkSync(real, live);
    const before = readFileSync(real, 'utf8');
    expect(() => safeWriteFile(live, 'x')).toThrow(/E_OUT_NOT_PLAIN_FILE/);
    expect(readFileSync(real, 'utf8')).toBe(before);
  });
  it('safeWriteFile writes a plain file outside git and replaces an existing plain file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ami-plain-'));
    const f = join(dir, 'sub', 'out.json');
    safeWriteFile(f, 'one');
    writeFileSync(join(dir, 'sub', 'other.json'), 'keep');
    safeWriteFile(f, 'two');
    expect(readFileSync(f, 'utf8')).toBe('two');
    expect(() => safeWriteFile(join(process.cwd(), 'nope.json'), 'x')).toThrow(/git checkout/);
  });
});

describe('candidate windowing', () => {
  const legacy = (from: number, to: number, width: number, overlap: number) => {
    const out = [];
    for (let a = from; a <= to; a += width - overlap) {
      const w = { from: a, to: Math.min(to, a + width - 1) };
      out.push(w);
      if (w.to >= to) break;
    }
    return out;
  };
  it('adds no redundant tail window at exact width and exact stride bounds', () => {
    expect(candidateWindows(0, 49)).toEqual([{ from: 0, to: 49 }]);
    expect(candidateWindows(0, 94)).toEqual([
      { from: 0, to: 49 },
      { from: 45, to: 94 },
    ]);
    expect(candidateWindows(0, 0)).toEqual([{ from: 0, to: 0 }]);
    expect(candidateWindows(10, 59)).toEqual([{ from: 10, to: 59 }]);
  });
  it('covers a partial tail and matches the previous loop for every length', () => {
    expect(candidateWindows(0, 99)).toEqual([
      { from: 0, to: 49 },
      { from: 45, to: 94 },
      { from: 90, to: 99 },
    ]);
    for (let to = 0; to < 300; to += 1)
      expect(candidateWindows(0, to)).toEqual(legacy(0, to, 50, 5));
  });
  it('supports a 25/5 schedule and rejects invalid settings', () => {
    expect(candidateWindows(0, 49, 25, 5)).toEqual([
      { from: 0, to: 24 },
      { from: 20, to: 44 },
      { from: 40, to: 49 },
    ]);
    expect(() => candidateWindows(0, 3, 4, 4)).toThrow(RangeError);
    expect(() => candidateWindows(3, 2)).toThrow(RangeError);
  });
});

describe('two-pass pipeline', () => {
  it('keeps only claims confirmed by their cited lines', async () => {
    const facts = [
      {
        topic: 'o1',
        kind: 'decision' as const,
        text: 'The launch is delayed',
        cite: { from: 2, to: 2 },
      },
      {
        topic: 'o1',
        kind: 'decision' as const,
        text: 'The launch is cancelled',
        cite: { from: 3, to: 3 },
      },
    ];
    const backend: Backend = {
      id: 'grounding',
      complete: async (req) =>
        JSON.stringify(
          req.system === GROUNDING_SYSTEM
            ? {
                checks: [
                  { id: 1, supported: false },
                  { id: 0, supported: true },
                ],
              }
            : {},
        ),
    };
    const result = await groundFacts(
      facts,
      [
        { text: 'Unused' },
        { text: 'The launch will be delayed.' },
        { text: 'The launch is still planned.' },
      ],
      backend,
    );
    expect(result.facts).toEqual([facts[0]]);
    expect(result.dropped).toBe(1);
  });

  it('fails closed when the verifier omits an item or its citation is invalid', async () => {
    const facts = [
      { topic: 'o1', kind: 'decision' as const, text: 'A claim', cite: { from: 1, to: 1 } },
      { topic: 'o1', kind: 'info' as const, text: 'No citation', cite: null },
    ];
    const backend: Backend = {
      id: 'grounding',
      complete: async () => JSON.stringify({ checks: [] }),
    };
    await expect(groundFacts(facts, [{ text: 'Evidence' }], backend)).resolves.toEqual({
      facts: [],
      dropped: 2,
    });
  });

  it('moves a span to the line that holds the quote, and drops it when none does', () => {
    const lines = M.lines;
    const chunk = { from: 0, to: 3 };
    expect(
      parseSpans({ spans: [{ lines: 'L1', quote: 'We decided not to hire' }] }, chunk, lines),
    ).toEqual([{ from: 4, to: 4 }]);
    expect(
      parseSpans({ spans: [{ lines: 'L2', quote: 'The launch budget' }] }, chunk, lines),
    ).toEqual([{ from: 2, to: 2 }]);
    expect(
      parseSpans({ spans: [{ lines: 'L2', quote: 'nothing like this anywhere' }] }, chunk, lines),
    ).toEqual([]);
  });
  it('parses spans: ranges, lists in one string, out-of-chunk and long spans dropped', () => {
    const chunk = { from: 0, to: 9 };
    expect(
      parseSpans({ spans: ['L2', 'L3-L4', 'L5, L7', 'L2', 'L1-L9', 'L40', 7] }, chunk),
    ).toEqual([
      { from: 2, to: 2 },
      { from: 3, to: 4 },
      { from: 5, to: 5 },
      { from: 7, to: 7 },
    ]);
    expect(parseSpans({ nope: 1 }, chunk)).toEqual([]);
  });
  it('cites the pass 1 span, drops "other", never trusts an owner field', async () => {
    const b = scripted(
      ['L1', 'L2', 'L3', 'L4'],
      [
        { id: 2, topic: 'o1', kind: 'number', text: 'Launch budget is $12,000', owner: 'B' },
        { id: 3, topic: 'o1', kind: 'decision', text: 'Marketing cut to $4,000' },
        { id: 4, topic: 'o2', kind: 'decision', text: 'No designer will be hired this quarter' },
        { id: 1, topic: 'o1', kind: 'other', text: 'Greeting' },
      ],
    );
    const g = await generateTwoPass(M, b);
    expect(g.facts.map((f) => f.cite)).toEqual([
      { from: 2, to: 2 },
      { from: 3, to: 3 },
      { from: 4, to: 4 },
    ]);
    expect(g.facts.every((f) => f.owner === undefined)).toBe(true);
    expect(g.verdicts).toEqual(['ok', 'ok', 'ok']);
    expect(g.dropped).toBe(1);
    expect(g.candidates.length).toBe(4);
  });
  it('shows which pass loses a fact', async () => {
    // pass 1 misses line 4 (decision); pass 2 mislabels line 3 as info
    const b = scripted(
      ['L2', 'L3'],
      [
        { id: 1, topic: 'o1', kind: 'info', text: 'Launch budget is $12,000' },
        { id: 2, topic: 'o1', kind: 'info', text: 'Marketing cut to $4,000' },
      ],
    );
    const g = await generateTwoPass(M, b);
    const d = diagnose(M, g);
    expect(d).toMatchObject({ located: 3, candidateHit: 2, factHit: 2, kindHit: 1, topicHit: 2 });
    expect(d.perKind.decision).toEqual({ located: 2, candidate: 1, fact: 1, kind: 0 });
  });
  it('re-anchors a fact whose number is not in its pass 1 span', async () => {
    const b = scripted(
      ['L1'],
      [{ id: 1, topic: 'o1', kind: 'decision', text: 'Marketing cut to $4,000' }],
    );
    const g = await generateTwoPass(M, b);
    expect(g.resolvedCites).toBe(1);
    expect(g.facts[0]!.resolved).toBe(true);
    const off = await generateTwoPass(M, b, { noResolve: true });
    expect(off.verdicts).toEqual(['unsupported']);
  });
  it('invented meetings carry evidence lines that hold the claim, and the hash is stable', () => {
    const s = synthMeeting(19);
    expect(s.facts.every((f) => f.line && f.line <= s.lines.length)).toBe(true);
    const dec = s.facts.find((f) => f.kind === 'decision' && f.value)!;
    expect(s.lines[dec.line! - 1]!.text).toContain(dec.value!);
    expect(twoPassPromptHash()).toMatch(/^[0-9a-f]{16}$/);
  });
  it('runs pass 1 in windows and pass 2 in batches, counting other and unanswered', async () => {
    const lines = Array.from({ length: 120 }, (_, k) => ({
      speaker: 'A',
      text: `Line number ${k + 1} here.`,
    }));
    const big: AgendaMeeting = { ...M, lines };
    let p1 = 0;
    const batches: number[] = [];
    const b: Backend = {
      id: 'w',
      complete: async (req) => {
        if (req.system === GROUNDING_SYSTEM) {
          const input = JSON.parse(req.user.slice(req.user.lastIndexOf('\n') + 1)) as {
            id: number;
          }[];
          return JSON.stringify({ checks: input.map(({ id }) => ({ id, supported: true })) });
        }
        if (req.system === CANDIDATE_SYSTEM) {
          p1 += 1;
          const first = Number(/\[L(\d+)\]/.exec(req.user)![1]);
          return JSON.stringify({ spans: [{ lines: `L${first}` }, { lines: `L${first + 1}` }] });
        }
        const labels = [...req.user.matchAll(/^(L\d+): /gm)].map((x) => x[1]!);
        batches.push(labels.length);
        return JSON.stringify({
          facts: labels
            .slice(1)
            .map((l, k) => ({ span: l, topic: 'o1', kind: k === 0 ? 'other' : 'info', text: 'x' })),
        });
      },
    };
    const g = await generateTwoPass(big, b);
    expect(p1).toBeGreaterThan(2);
    expect(Math.max(...batches)).toBeLessThanOrEqual(12);
    expect(g.unanswered).toBe(batches.length);
    expect(g.other).toBe(batches.length);
  });
  it('grounds the citation that is kept after re-anchoring, and refuses an unsupported replacement', async () => {
    const shown: string[] = [];
    const base = scripted(
      ['L1'],
      [{ id: 1, topic: 'o1', kind: 'decision', text: 'Marketing cut to $4,000' }],
    );
    const backend: Backend = {
      id: 'g',
      complete: async (req) => {
        if (req.system !== GROUNDING_SYSTEM) return base.complete(req);
        const asked = JSON.parse(req.user.slice(req.user.lastIndexOf('\n') + 1)) as {
          id: number;
          evidence: string;
        }[];
        shown.push(...asked.map((a) => a.evidence));
        return JSON.stringify({ checks: asked.map(({ id }) => ({ id, supported: false })) });
      },
    };
    const g = await generateTwoPass(M, backend);
    // the check saw the replacement line (L3), not the stale model citation (L1)
    expect(shown.length).toBe(1);
    expect(shown[0]).toContain('[L3]');
    expect(shown[0]).not.toContain('[L1]');
    expect(g.facts).toEqual([]);
    expect(g.groundingDropped).toBe(1);
  });

  it('credits one predicted decision to at most one gold decision', async () => {
    const two: AgendaMeeting = {
      ...M,
      facts: [
        M.facts[1]!,
        { topic: 'o1', kind: 'decision', text: 'Another choice on the same line', line: 3 },
      ],
    };
    const b = scripted(
      ['L3'],
      [{ id: 1, topic: 'o1', kind: 'decision', text: 'Marketing cut to $4,000' }],
    );
    const g = await generateTwoPass(two, b);
    const embed = async (t: string[]) => t.map(() => Float32Array.of(1));
    const d = await decisionDiag(two, g, g.verdicts, [-1, -1], embed, 0.99);
    expect(d.gold).toBe(2);
    expect(d.keptAsDecision).toBe(1);
    expect(d.spanCovered).toBe(1);
  });

  it('does not let an earlier weaker claim use up the one that holds the value', async () => {
    const b = scripted(
      ['L3'],
      [{ id: 1, topic: 'o1', kind: 'decision', text: 'Marketing cut to $4,000' }],
    );
    const g = await generateTwoPass(M, b);
    const strong = g.facts[0]!;
    const weak = { ...strong, text: 'Marketing spend was reduced' };
    const embed = async (t: string[]) => t.map(() => Float32Array.of(1));
    const r = { ...g, facts: [weak, strong] };
    const d = await decisionDiag(M, r, ['ok', 'ok'], [-1, -1, -1], embed, 0.99);
    expect(d.spanCovered).toBe(1);
    const flipped = await decisionDiag(
      M,
      { ...g, facts: [strong, weak] },
      ['ok', 'ok'],
      [-1, -1, -1],
      embed,
      0.99,
    );
    expect(flipped.spanCovered).toBe(1);
  });

  it('explains uncredited decisions at the scorer, numbers only', async () => {
    const b = scripted(
      ['L3', 'L4'],
      [
        { id: 1, topic: 'o1', kind: 'decision', text: 'Marketing cut to $4,000' },
        { id: 2, topic: 'o1', kind: 'decision', text: 'No designer hired' },
      ],
    );
    const g = await generateTwoPass(M, b);
    const embed = async (t: string[]) => t.map(() => Float32Array.of(1));
    // pretend the original scorer credited nothing
    const d = await decisionDiag(M, g, g.verdicts, [-1, -1, -1], embed, 0.99);
    expect(d).toMatchObject({
      gold: 2,
      candidate: 2,
      keptAsDecision: 2,
      keptOk: 2,
      spanCovered: 2,
      originalCredited: 0,
      topicRight: 1,
    });
    expect(
      d.notCredited.claimTextBelowTau +
        d.notCredited.citationNotSupported +
        d.notCredited.otherFactCheckOrAssignment,
    ).toBe(2);
    expect(d.rows.length).toBe(2);
  });
  it('keeps claim text out of the diagnostic unless the caller opts in', async () => {
    const b = scripted(
      ['L3', 'L4'],
      [
        { id: 1, topic: 'o1', kind: 'decision', text: 'Marketing cut to $4,000' },
        { id: 2, topic: 'o1', kind: 'decision', text: 'No designer hired' },
      ],
    );
    const g = await generateTwoPass(M, b);
    const embed = async (t: string[]) => t.map(() => Float32Array.of(1));
    const off = await decisionDiag(M, g, g.verdicts, [-1, -1, -1], embed, 0.99);
    expect(off.texts).toEqual([]);
    const on = await decisionDiag(M, g, g.verdicts, [-1, -1, -1], embed, 0.99, { withText: true });
    expect(on.texts).toHaveLength(2);
  });
  it('marks a decision credited only when the scorer paired that claim with that gold', async () => {
    const b = scripted(
      ['L3', 'L4'],
      [
        { id: 1, topic: 'o1', kind: 'decision', text: 'Marketing cut to $4,000' },
        { id: 2, topic: 'o2', kind: 'decision', text: 'No designer hired' },
      ],
    );
    const g = await generateTwoPass(M, b);
    const embed = async (t: string[]) => t.map(() => Float32Array.of(1));
    const opts = { withText: true };
    const same = await decisionDiag(M, g, g.verdicts, [-1, 0, 1], embed, 0.99, opts);
    expect(same.texts.map((t) => t.credited)).toEqual([true, true]);
    expect(same.rows.map((r) => r[7])).toEqual([1, 1]);
    // Each gold is credited, but to the other claim: neither covering claim was paired with it.
    const crossed = await decisionDiag(M, g, g.verdicts, [-1, 1, 0], embed, 0.99, opts);
    expect(crossed.texts.map((t) => t.credited)).toEqual([false, false]);
    expect(crossed.rows.map((r) => r[7])).toEqual([0, 0]);
  });
  it('allows text only for invented meetings, with the flag, outside git', () => {
    const out = join(tmpdir(), 'scrb-text-diag-test', 'r.json');
    expect(() => checkTextOptIn({ amiIds: [], out })).not.toThrow();
    expect(() => checkTextOptIn({ amiIds: ['ES2002a'], out })).toThrow(/non-synthetic/);
    expect(() => checkTextOptIn({ amiIds: [], out: undefined })).toThrow(/--out/);
    expect(() => checkTextOptIn({ amiIds: [], out: 'docs/r.json' })).toThrow(/git checkout/);
    expect(textAllowedFor(true, 'synth-19')).toBe(true);
    expect(textAllowedFor(false, 'synth-19')).toBe(false);
    expect(textAllowedFor(true, 'ami-ES2002a')).toBe(false);
  });
});
