/**
 * Gate 6 recall by recorded judgement (a fairer companion to the 50% word-overlap rule).
 *
 * Why: the word-overlap rule misses the same point worded differently, and on a fresh set two
 * readers found it understated recall by 21 to 23 points. Nothing here replaces the rule or the
 * gate target; the rule's figure is always reported next to this one.
 *
 * How it stays deterministic and auditable. For every reference sentence the scorer pairs it
 * with output items:
 *   - rule pair: the old rule matches (at least 50% of the reference's content words);
 *   - candidate pair: no rule match but a loose overlap (see `isCandidate`), so a judge should look;
 *   - everything else is implicitly "different".
 * A judge (a person, an agent, or the local model with the fixed prompt below) records a verdict
 * per pair: same, partial or different. Verdicts live in a mapping file keyed by text hashes, so a
 * verdict is reused whenever the same output text appears again (for example in the other arm of
 * an A/B run) and carries no transcript or reference text. An unjudged candidate is "pending", and
 * the score is reported as a range, so a missing judgement is visible and never silently counted.
 * The same inputs and mapping always give the same figures.
 *
 * Per reference sentence the best pair wins: same > partial > pending > different. A recorded
 * verdict overrides the rule either way, so a judge can also reject a rule match.
 */
import { createHash } from 'node:crypto';
import { contentTokens, coverage } from '../src/text.js';

export type Verdict = 'same' | 'partial' | 'different';
export type Status = 'covered' | 'partial' | 'pending' | 'omitted';

export interface Decision {
  /** Hash of the reference sentence (see `textHash`). */
  ref: string;
  /** Hash of the output item text. */
  item: string;
  verdict: Verdict;
  /** Optional short category such as "wording" or "wrong version"; never transcript text. */
  note?: string;
}

export interface Mapping {
  version: 1;
  meeting: string;
  /** Who judged: a reader's label, or `llm:<model>:<promptHash>` for the local model (gate6.ts). */
  judge: string;
  decisions: Decision[];
}

const VERDICTS = new Set(['same', 'partial', 'different']);

/** Reads a mapping file and refuses one that is malformed or belongs to another meeting. */
export function parseMapping(json: string, meeting: string): Mapping {
  const m = JSON.parse(json) as Partial<Mapping>;
  if (m.version !== 1 || m.meeting !== meeting || typeof m.judge !== 'string')
    throw new Error(`mapping is not a version 1 mapping for ${meeting}`);
  if (!Array.isArray(m.decisions) || m.decisions.some((d) => !VERDICTS.has(d?.verdict)))
    throw new Error('mapping has a missing or unknown verdict');
  return m as Mapping;
}

export interface Pair {
  ref: string;
  item: string;
  refText: string;
  itemText: string;
  /** True when the old 50% word-overlap rule matches this pair. */
  rule: boolean;
  /** Dice overlap of content words, used only to rank candidates. */
  score: number;
}

export interface RefResult {
  ref: string;
  status: Status;
  /** Why: the verdict source of the winning pair, or "none". */
  basis: 'judged' | 'rule' | 'none';
}

export const MATCH = 0.5;
export const CANDIDATES_PER_REF = 3;

/** Stable, text-free identity for a sentence: spacing and case are ignored. */
export function textHash(text: string): string {
  const norm = text.toLowerCase().replace(/\s+/g, ' ').trim();
  return createHash('sha256').update(norm).digest('hex').slice(0, 12);
}

const shared = (a: Set<string>, b: Set<string>): number => {
  let n = 0;
  for (const t of a) if (b.has(t)) n += 1;
  return n;
};

/**
 * A pair worth a judge's time when the rule does not match: at least two content words in common
 * and either a quarter of the reference or half of the (usually shorter) output item overlaps.
 * Chosen to catch "reference is a longer sentence than the output item", the observed failure.
 */
function isCandidate(ref: Set<string>, item: Set<string>): boolean {
  const both = shared(ref, item);
  if (both < 2) return false;
  return both / ref.size >= 0.25 || both / item.size >= 0.5;
}

/** Rule matches plus the best loose candidates for one reference sentence. */
export function pairsFor(refText: string, items: string[], perRef = CANDIDATES_PER_REF): Pair[] {
  const ref = contentTokens(refText);
  const rule: Pair[] = [];
  const loose: Pair[] = [];
  const seen = new Set<string>();
  for (const itemText of items) {
    const item = contentTokens(itemText);
    const key = textHash(itemText);
    if (seen.has(key) || ref.size === 0 || item.size === 0) continue;
    seen.add(key);
    const isRule = coverage(ref, item) >= MATCH;
    if (!isRule && !isCandidate(ref, item)) continue;
    const both = shared(ref, item);
    const pair: Pair = {
      ref: textHash(refText),
      item: key,
      refText,
      itemText,
      rule: isRule,
      score: (2 * both) / (ref.size + item.size),
    };
    (isRule ? rule : loose).push(pair);
  }
  const byScore = (a: Pair, b: Pair): number => b.score - a.score || a.item.localeCompare(b.item);
  return [...rule.sort(byScore), ...loose.sort(byScore).slice(0, perRef)];
}

const RANK: Record<Status, number> = { covered: 3, partial: 2, pending: 1, omitted: 0 };

/** Resolve every reference sentence against the output items and the recorded verdicts. */
export function resolve(refs: string[], items: string[], mapping?: Mapping): RefResult[] {
  const verdicts = new Map<string, Verdict>();
  for (const d of mapping?.decisions ?? []) verdicts.set(`${d.ref}/${d.item}`, d.verdict);
  return refs.map((refText) => {
    let best: RefResult = { ref: textHash(refText), status: 'omitted', basis: 'none' };
    for (const pair of pairsFor(refText, items)) {
      const recorded = verdicts.get(`${pair.ref}/${pair.item}`);
      let status: Status;
      let basis: RefResult['basis'] = 'judged';
      if (recorded)
        status = recorded === 'same' ? 'covered' : recorded === 'partial' ? 'partial' : 'omitted';
      else if (pair.rule) {
        status = 'covered';
        basis = 'rule';
      } else {
        status = 'pending';
        basis = 'none';
      }
      if (RANK[status] > RANK[best.status]) best = { ref: pair.ref, status, basis };
    }
    return best;
  });
}

export interface RecallFigures {
  total: number;
  covered: number;
  partial: number;
  pending: number;
  omitted: number;
  /** Covered by the old rule alone, for the side-by-side figure. */
  ruleOnly: number;
  /** Covered only because a judge said so. */
  judgedCovered: number;
  strict: number | null;
  withPartial: number | null;
  /** Upper bound if every pending pair were judged the best way. */
  upper: number | null;
}

export function figures(results: RefResult[], refs: string[], items: string[]): RecallFigures {
  const count = (s: Status): number => results.filter((r) => r.status === s).length;
  const total = results.length;
  const ruleOnly = refs.filter((r) => pairsFor(r, items).some((p) => p.rule)).length;
  const covered = count('covered');
  const partial = count('partial');
  const pending = count('pending');
  const frac = (n: number): number | null => (total ? n / total : null);
  return {
    total,
    covered,
    partial,
    pending,
    omitted: count('omitted'),
    ruleOnly,
    judgedCovered: results.filter((r) => r.status === 'covered' && r.basis === 'judged').length,
    strict: frac(covered),
    withPartial: frac(covered + partial),
    upper: frac(covered + partial + pending),
  };
}

/** Pairs still waiting for a verdict, de-duplicated, for a judge to fill in. */
export function pendingPairs(refs: string[], items: string[], mapping?: Mapping): Pair[] {
  const done = new Set((mapping?.decisions ?? []).map((d) => `${d.ref}/${d.item}`));
  const out: Pair[] = [];
  for (const ref of refs)
    for (const pair of pairsFor(ref, items))
      if (!pair.rule && !done.has(`${pair.ref}/${pair.item}`)) out.push(pair);
  return out;
}

/** Item-level agreement between two judges over the pairs both recorded. */
export function agreement(a: Mapping, b: Mapping) {
  const second = new Map(b.decisions.map((d) => [`${d.ref}/${d.item}`, d.verdict]));
  let both = 0;
  let same = 0;
  let coveredAgree = 0;
  for (const d of a.decisions) {
    const other = second.get(`${d.ref}/${d.item}`);
    if (!other) continue;
    both += 1;
    if (other === d.verdict) same += 1;
    if ((other === 'same') === (d.verdict === 'same')) coveredAgree += 1;
  }
  return {
    both,
    same,
    coveredAgree,
    onlyA: a.decisions.length - both,
    onlyB: b.decisions.length - both,
  };
}

/** The fixed prompt for the optional model judge; its hash is part of the judge label. */
export const JUDGE_SYSTEM =
  'You compare two sentences from meeting notes. Answer "same" if the second states the same decision or action as the first, even in different words. Answer "partial" if it states only part of the first, or the same topic with a materially different detail. Answer "different" if it says something else, the opposite, or an older version.';
export const JUDGE_PROMPT_HASH = createHash('sha256')
  .update(JUDGE_SYSTEM)
  .digest('hex')
  .slice(0, 8);

export type PairJudge = (pair: Pair) => Promise<Verdict>;

/** Ask a judge about every pending pair and return the grown mapping (input is not changed). */
export async function judgePending(
  refs: string[],
  items: string[],
  mapping: Mapping,
  judge: PairJudge,
): Promise<Mapping> {
  const decisions = [...mapping.decisions];
  for (const pair of pendingPairs(refs, items, mapping))
    decisions.push({ ref: pair.ref, item: pair.item, verdict: await judge(pair) });
  return { ...mapping, decisions };
}
