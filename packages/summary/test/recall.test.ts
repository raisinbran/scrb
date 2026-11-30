import { describe, expect, it } from 'vitest';
import {
  agreement,
  figures,
  judgePending,
  parseMapping,
  pairsFor,
  pendingPairs,
  resolve,
  textHash,
  type Mapping,
} from '../eval/recall.js';

// Invented sentences. REF is a longer sentence than the output item that states the same point.
const REF =
  'The project manager will book the large conference room for the Thursday quarterly review demo';
const SHORT = 'Book conference room for Thursday';
const OTHER = 'Order lunch for the whole design team';
const items = [SHORT, OTHER];
const map = (decisions: Mapping['decisions']): Mapping => ({
  version: 1,
  meeting: 'T',
  judge: 'reader',
  decisions,
});

describe('textHash', () => {
  it('ignores case and spacing and differs for different text', () => {
    expect(textHash('Book  the room')).toBe(textHash('book the room'));
    expect(textHash('Book the room')).not.toBe(textHash('Book the hall'));
  });
});

describe('pairsFor', () => {
  it('flags a longer reference as a candidate the old rule misses', () => {
    const pairs = pairsFor(REF, items);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]!.rule).toBe(false);
    expect(pairs[0]!.itemText).toBe(SHORT);
  });
  it('marks a close wording as a rule pair and ranks rule pairs first', () => {
    const close = 'Project manager will book the large conference room Thursday demo';
    const pairs = pairsFor(REF, [SHORT, close]);
    expect(pairs[0]!.itemText).toBe(close);
    expect(pairs[0]!.rule).toBe(true);
  });
  it('drops items sharing fewer than two content words', () => {
    expect(pairsFor(REF, ['Thursday']).length).toBe(0);
  });
  it('lists a repeated output text once', () => {
    expect(pairsFor(REF, [SHORT, SHORT])).toHaveLength(1);
  });
});

describe('resolve', () => {
  it('reports an unjudged candidate as pending, not covered or omitted', () => {
    const [r] = resolve([REF], items);
    expect(r!.status).toBe('pending');
  });
  it('covers on a recorded same verdict and counts it as judged', () => {
    const m = map([{ ref: textHash(REF), item: textHash(SHORT), verdict: 'same' }]);
    const results = resolve([REF], items, m);
    expect(results[0]).toMatchObject({ status: 'covered', basis: 'judged' });
    const f = figures(results, [REF], items);
    expect(f).toMatchObject({ covered: 1, judgedCovered: 1, ruleOnly: 0, strict: 1 });
  });
  it('turns a different verdict into omitted and partial into partial', () => {
    const diff = map([{ ref: textHash(REF), item: textHash(SHORT), verdict: 'different' }]);
    expect(resolve([REF], items, diff)[0]!.status).toBe('omitted');
    const part = map([{ ref: textHash(REF), item: textHash(SHORT), verdict: 'partial' }]);
    const f = figures(resolve([REF], items, part), [REF], items);
    expect(f).toMatchObject({ partial: 1, strict: 0, withPartial: 1 });
  });
  it('lets a judge reject a rule match', () => {
    const close = 'Project manager will book the large conference room Thursday demo';
    expect(resolve([REF], [close])[0]).toMatchObject({ status: 'covered', basis: 'rule' });
    const m = map([{ ref: textHash(REF), item: textHash(close), verdict: 'different' }]);
    expect(resolve([REF], [close], m)[0]!.status).toBe('omitted');
  });
  it('ignores a verdict whose output text is no longer present', () => {
    const m = map([
      { ref: textHash(REF), item: textHash('Something that was removed'), verdict: 'same' },
    ]);
    expect(resolve([REF], items, m)[0]!.status).toBe('pending');
  });
  it('marks a reference with nothing nearby as omitted', () => {
    expect(resolve(['Sign the vendor contract in March'], items)[0]!.status).toBe('omitted');
  });
  it('is repeatable', () => {
    expect(resolve([REF, 'x y z'], items)).toEqual(resolve([REF, 'x y z'], items));
  });
});

describe('figures bounds', () => {
  it('gives a best case that counts pending as covered', () => {
    const f = figures(
      resolve([REF, 'Sign the vendor contract in March'], items),
      [REF, 'x'],
      items,
    );
    expect(f).toMatchObject({ total: 2, pending: 1, omitted: 1, strict: 0, upper: 0.5 });
  });
});

describe('judging workflow', () => {
  it('lists pending pairs, fills them with a judge and then has none left', async () => {
    expect(pendingPairs([REF], items, map([]))).toHaveLength(1);
    const filled = await judgePending([REF], items, map([]), async () => 'same');
    expect(filled.decisions).toHaveLength(1);
    expect(pendingPairs([REF], items, filled)).toHaveLength(0);
    expect(resolve([REF], items, filled)[0]!.status).toBe('covered');
  });
});

describe('agreement', () => {
  it('counts shared, matching and covered-versus-not agreement', () => {
    const d = (item: string, verdict: 'same' | 'partial' | 'different') => ({
      ref: 'r',
      item,
      verdict,
    });
    const a = map([d('1', 'same'), d('2', 'partial'), d('3', 'different'), d('4', 'same')]);
    const b = map([d('1', 'same'), d('2', 'different'), d('3', 'different'), d('5', 'same')]);
    expect(agreement(a, b)).toEqual({ both: 3, same: 2, coveredAgree: 3, onlyA: 1, onlyB: 1 });
  });
});

describe('candidate cap, pending rules and mapping checks', () => {
  const many = Array.from({ length: 6 }, (_, i) => `Book conference room Thursday variant${i}`);
  it('keeps at most three loose candidates per reference', () => {
    expect(pairsFor(REF, many).filter((p) => !p.rule)).toHaveLength(3);
  });
  it('leaves rule pairs and judged pairs out of the pending list', () => {
    const close = 'Project manager will book the large conference room Thursday demo';
    expect(pendingPairs([REF], [close], map([]))).toHaveLength(0);
    const done = map([{ ref: textHash(REF), item: textHash(SHORT), verdict: 'different' }]);
    expect(pendingPairs([REF], items, done)).toHaveLength(0);
  });
  it('counts rule matches in ruleOnly and ranks partial above pending', () => {
    const close = 'Project manager will book the large conference room Thursday demo';
    expect(figures(resolve([REF], [close]), [REF], [close]).ruleOnly).toBe(1);
    const m = map([{ ref: textHash(REF), item: textHash(SHORT), verdict: 'partial' }]);
    const two = [SHORT, 'Review Thursday agenda'];
    expect(resolve([REF], two, m)[0]!.status).toBe('partial');
  });
  it('does not change the mapping it is given', async () => {
    const start = map([]);
    await judgePending([REF], items, start, async () => 'same');
    expect(start.decisions).toHaveLength(0);
  });
  it('rejects a mapping for another meeting or with an unknown verdict', () => {
    const ok = JSON.stringify(map([]));
    expect(parseMapping(ok, 'T').judge).toBe('reader');
    expect(() => parseMapping(ok, 'Other')).toThrow();
    const bad = JSON.stringify(map([{ ref: 'r', item: 'i', verdict: 'maybe' as never }]));
    expect(() => parseMapping(bad, 'T')).toThrow();
  });
});
