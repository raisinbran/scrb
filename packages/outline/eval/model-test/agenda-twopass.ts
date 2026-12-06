import { cleanClaim, containment, usableClaim } from './agenda-hygiene.js';
import { existsSync, lstatSync, mkdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import {
  parseLines,
  reanchor,
  toFacts,
  verifyWhy,
  type AgendaMeeting,
  type Cause,
  type FactKind,
  type GenFact,
  type GenResult,
} from './agenda.js';
import type { Backend } from './backend.js';
import {
  CANDIDATE_SYSTEM,
  CLASSIFY_SYSTEM,
  GROUNDING_SYSTEM,
  promptCandidates,
  promptClassify,
  promptGrounding,
} from './prompts.js';
import { citationSupported, dot, similarity, type Embed, type Word } from './match.js';
import { numbersOf, reconcile, type ReconcileStats } from './reconcile.js';
import { parseJson, prepare } from './run.js';
import { parseOutline } from '../../src/parse.js';

/**
 * Two-pass agenda notes. Pass 1 lists candidate line spans (no kind, no topic). Pass 2 classifies each
 * candidate, assigns an agenda topic and rewrites it as one claim. The citation of a fact is its pass-1
 * span, so the model never has to restate line numbers in pass 2. Dev-only.
 */

export interface Span {
  from: number;
  to: number;
}

export interface TwoPassResult extends GenResult {
  /** Candidate spans per chunk after pass 1 (1-based inclusive lines). */
  candidates: Span[];
  /** Candidates the classifier left out (kind "other" or no entry). */
  dropped: number;
  failedPass1: number;
  failedPass2: number;
  errors: string[];
  /** Candidates the classifier called "other", and candidates it did not answer. */
  other: number;
  unanswered: number;
  /** Classified facts rejected because the local entailment check did not confirm support. */
  groundingDropped: number;
  /** Classified facts dropped because the cleaned claim was too short, stuttered or was a sign-off. */
  hygieneDropped: number;
  /** Claims whose text the clean-up changed (markers always; leading filler only with hygiene on). */
  hygieneRewritten: number;
}

export async function groundFacts(
  facts: readonly GenFact[],
  lines: readonly { text: string }[],
  backend: Backend,
): Promise<{ facts: GenFact[]; dropped: number }> {
  if (facts.length === 0) return { facts: [], dropped: 0 };
  const request: { id: number; claim: string; evidence: string }[] = [];
  const invalid = new Set<number>();
  facts.forEach((fact, index) => {
    const cite = fact.cite;
    if (!cite || cite.from < 1 || cite.to < cite.from || cite.to > lines.length) {
      invalid.add(index);
      return;
    }
    request.push({
      id: index,
      claim: fact.text,
      evidence: lines
        .slice(cite.from - 1, cite.to)
        .map((line, offset) => `[L${cite.from + offset}] ${line.text}`)
        .join('\n'),
    });
  });
  if (request.length === 0) return { facts: [], dropped: facts.length };
  try {
    const parsed = parseJson(
      await backend.complete({ system: GROUNDING_SYSTEM, user: promptGrounding(request) }),
    ) as { checks?: { id?: unknown; supported?: unknown }[] };
    if (!Array.isArray(parsed.checks) || parsed.checks.length !== request.length)
      return { facts: [], dropped: facts.length };
    const checks = new Map<number, boolean>();
    for (const check of parsed.checks) {
      if (
        typeof check.id !== 'number' ||
        !Number.isInteger(check.id) ||
        typeof check.supported !== 'boolean' ||
        checks.has(check.id) ||
        !request.some((item) => item.id === check.id)
      )
        return { facts: [], dropped: facts.length };
      checks.set(check.id, check.supported);
    }
    const kept = facts.filter((_, index) => !invalid.has(index) && checks.get(index) === true);
    return { facts: kept, dropped: facts.length - kept.length };
  } catch {
    return { facts: [], dropped: facts.length };
  }
}

const norm = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9$]+/g, ' ')
    .trim();

/**
 * Pass 1 reply: spans as {"lines","quote"} (or a bare "L12-L14" string). When a quote is given and the
 * lines do not hold it, the span moves to the nearest line in the chunk that does, which cancels the
 * model's line-number drift; with no such line the span is dropped.
 */
export function parseSpans(
  raw: unknown,
  chunk: { from: number; to: number },
  lines: readonly { text: string }[] = [],
): Span[] {
  const obj = raw as { spans?: unknown } | null;
  const arr = Array.isArray(obj?.spans) ? (obj!.spans as unknown[]) : [];
  const out: Span[] = [];
  const seen = new Set<string>();
  for (const item of arr) {
    const rec =
      typeof item === 'object' && item !== null ? (item as Record<string, unknown>) : null;
    const text = rec ? rec.lines : item;
    const quote = rec && typeof rec.quote === 'string' ? norm(rec.quote) : '';
    const parts = typeof text === 'string' ? text.split(/[,;]/) : [];
    for (const part of parts) {
      let s = parseLines(part, chunk.to + 1);
      if (s && (s.from < chunk.from + 1 || s.to > chunk.to + 1 || s.to - s.from > 2)) s = null;
      if (quote.split(' ').length >= 2 && lines.length > 0) {
        const holds = (a: number, b: number): boolean =>
          norm(
            lines
              .slice(a - 1, b)
              .map((l) => l.text)
              .join(' '),
          ).includes(quote);
        if (!s || !holds(s.from, s.to)) {
          const len = s ? s.to - s.from : 0;
          const near = s ? s.from : Math.floor((chunk.from + chunk.to) / 2) + 1;
          let best: number | null = null;
          for (let a = chunk.from + 1; a + len <= chunk.to + 1; a += 1)
            if (holds(a, a + len) && (best === null || Math.abs(a - near) < Math.abs(best - near)))
              best = a;
          s = best === null ? null : { from: best, to: best + len };
        }
      }
      if (!s) continue;
      const k = `${s.from}-${s.to}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(s);
    }
  }
  return out.sort((a, b) => a.from - b.from || a.to - b.to);
}

const KINDS2: Record<string, FactKind | 'drop'> = {
  decision: 'decision',
  action: 'action',
  date: 'date',
  number: 'info',
  caveat: 'caveat',
  question: 'question',
  info: 'info',
  other: 'drop',
};

const WINDOW = 50;
const OVERLAP = 5;
const BATCH = 12;

/**
 * Overlapping pass-1 windows over inclusive, zero-based chunk bounds. Stops as soon as a window reaches
 * the last line, so no redundant tail window is produced.
 */
export function candidateWindows(
  from: number,
  to: number,
  width = WINDOW,
  overlap = OVERLAP,
): Span[] {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from)
    throw new RangeError('Invalid chunk bounds');
  if (
    !Number.isInteger(width) ||
    width < 1 ||
    !Number.isInteger(overlap) ||
    overlap < 0 ||
    overlap >= width
  )
    throw new RangeError('Invalid window width or overlap');
  const out: Span[] = [];
  for (let start = from; start <= to; start += width - overlap) {
    const end = Math.min(to, start + width - 1);
    out.push({ from: start, to: end });
    if (end >= to) break;
  }
  return out;
}

export async function generateTwoPass(
  m: AgendaMeeting,
  backend: Backend,
  opts: { noResolve?: boolean; hygiene?: boolean } = {},
): Promise<TwoPassResult> {
  const items = parseOutline(m.agenda).items;
  const p = prepare(m);
  let facts: GenFact[] = [];
  const reconciled: ReconcileStats = { duplicates: 0, reversals: 0 };
  const candidates: Span[] = [];
  let dropped = 0;
  let otherCount = 0;
  let unanswered = 0;
  let failedPass1 = 0;
  let failedPass2 = 0;
  let resolvedCites = 0;
  let groundingDropped = 0;
  let hygieneDropped = 0;
  let rewritten = 0;
  const errors: string[] = [];
  const label = (sp: Span): string => (sp.from === sp.to ? `L${sp.from}` : `L${sp.from}-L${sp.to}`);
  for (const c of p.chunks) {
    // Pass 1 runs on short windows: a 7B model finds more in 50 lines than in 200.
    const spans: Span[] = [];
    const have = new Set<string>();
    for (const w of candidateWindows(c.from, c.to)) {
      const transcript = m.lines
        .slice(w.from, w.to + 1)
        .map((l, k) => `[L${w.from + k + 1}] ${l.speaker}: ${l.text}`)
        .join('\n');
      try {
        const out = await backend.complete({
          system: CANDIDATE_SYSTEM,
          user: promptCandidates(transcript),
        });
        for (const sp of parseSpans(parseJson(out), w, m.lines))
          if (!have.has(label(sp))) {
            have.add(label(sp));
            spans.push(sp);
          }
      } catch (e) {
        failedPass1 += 1;
        errors.push(`p1:${e instanceof Error ? e.message : 'x'}`);
      }
    }
    spans.sort((x, y) => x.from - y.from || x.to - y.to);
    candidates.push(...spans);
    // Pass 2 answers every candidate, in batches.
    for (let b = 0; b < spans.length; b += BATCH) {
      const batch = spans.slice(b, b + BATCH);
      try {
        const cand = batch.map((sp) => ({
          label: label(sp),
          text: m.lines
            .slice(sp.from - 1, sp.to)
            .map((l, k) => `[L${sp.from + k}] ${l.text}`)
            .join(' '),
        }));
        const out = await backend.complete({
          system: CLASSIFY_SYSTEM,
          user: promptClassify(items, cand),
        });
        const parsed = parseJson(out) as { facts?: { span?: unknown }[] };
        const raw = Array.isArray(parsed.facts) ? parsed.facts : [];
        const incoming: GenFact[] = [];
        const answered = new Set<string>();
        for (const r of raw) {
          const key = typeof r.span === 'string' ? r.span.replace(/\s+/g, '') : '';
          const span = batch.find((sp) => label(sp) === key);
          if (!span || answered.has(key)) continue;
          answered.add(key);
          const kindRaw = String((r as { kind?: unknown }).kind ?? '').toLowerCase();
          const kind = KINDS2[kindRaw];
          if (kind === undefined || kind === 'drop') {
            otherCount += 1;
            continue;
          }
          const [g] = toFacts(
            { facts: [{ ...r, kind, cite: `L${span.from}-L${span.to}` }] },
            m.lines.length,
          );
          if (!g) continue;
          const before = g.text;
          g.text = cleanClaim(g.text, { filler: opts.hygiene === true });
          if (g.text !== before) rewritten += 1;
          if (opts.hygiene && !usableClaim(g.text).ok) {
            hygieneDropped += 1;
            continue;
          }
          delete g.owner;
          g.cite = { ...span };
          incoming.push(g);
        }
        unanswered += batch.length - answered.size;
        dropped += batch.length - incoming.length;
        // Re-anchor first, then ground: the entailment check must see the citation that is kept.
        if (!opts.noResolve)
          for (const f of incoming) {
            const w = verifyWhy(f, items, m.lines);
            if (
              w.cause === 'ok' ||
              w.cause === 'topic' ||
              w.cause === 'polarity' ||
              w.cause === 'stale'
            )
              continue;
            const found = reanchor(f, m.lines, c);
            if (found) {
              f.cite = found;
              delete f.citeIssue;
              f.resolved = true;
              resolvedCites += 1;
            }
          }
        const grounded = await groundFacts(incoming, m.lines, backend);
        groundingDropped += grounded.dropped;
        facts = reconcile(facts, grounded.facts, reconciled);
      } catch (e) {
        failedPass2 += 1;
        errors.push(`p2:${e instanceof Error ? e.message : 'x'}`);
      }
    }
  }
  const why = facts.map((f) => verifyWhy(f, items, m.lines));
  const causes: Record<string, number> = {};
  for (const w of why) causes[w.cause] = (causes[w.cause] ?? 0) + 1;
  return {
    facts,
    verdicts: why.map((w) => w.verdict),
    causes,
    why: why.map((w) => w.cause as Cause),
    resolvedCites,
    failedChunks: failedPass1 + failedPass2,
    chunks: p.chunks.length,
    reconciled,
    candidates,
    dropped,
    failedPass1,
    failedPass2,
    errors,
    other: otherCount,
    unanswered,
    groundingDropped,
    hygieneDropped,
    hygieneRewritten: rewritten,
  };
}

const cls = (k: FactKind): string => (k === 'info' || k === 'caveat' ? 'note' : k);

export interface PassDiagnosis {
  /** Reference facts that carry a known evidence line. */
  located: number;
  /** Pass 1: a candidate span covers the evidence line. */
  candidateHit: number;
  /** After pass 2: some fact cites a span covering the line. */
  factHit: number;
  /** After pass 2: that fact has the reference's kind (info and caveat count together). */
  kindHit: number;
  /** After pass 2: that fact is filed under the reference's topic. */
  topicHit: number;
  perKind: Record<string, { located: number; candidate: number; fact: number; kind: number }>;
}

/** Shows which pass loses reference facts. Needs fixtures with evidence lines (the invented meetings). */
export function diagnose(m: AgendaMeeting, r: TwoPassResult): PassDiagnosis {
  const d: PassDiagnosis = {
    located: 0,
    candidateHit: 0,
    factHit: 0,
    kindHit: 0,
    topicHit: 0,
    perKind: {},
  };
  for (const ref of m.facts) {
    const evidenceLines = ref.evidenceLines ?? (ref.line ? [ref.line] : []);
    if (evidenceLines.length === 0) continue;
    const k = ref.kind;
    const pk = (d.perKind[k] ??= { located: 0, candidate: 0, fact: 0, kind: 0 });
    d.located += 1;
    pk.located += 1;
    const coversEvidence = (span: Span): boolean =>
      evidenceLines.some((line) => span.from <= line && line <= span.to);
    const cand = r.candidates.some(coversEvidence);
    if (cand) {
      d.candidateHit += 1;
      pk.candidate += 1;
    }
    const f = r.facts.find((x) => !x.resolved && x.cite && coversEvidence(x.cite));
    if (!f) continue;
    d.factHit += 1;
    pk.fact += 1;
    if (cls(f.kind) === cls(ref.kind)) {
      d.kindHit += 1;
      pk.kind += 1;
    }
    if (f.topic === ref.topic || (f.topic === 'new' && f.newTopic === ref.topic)) d.topicHit += 1;
  }
  return d;
}

export interface DecisionDiag {
  /** Empty unless the caller opts in with `withText` (synthetic runs only, see `checkTextOptIn`). */
  texts: {
    claim: string;
    reference: string;
    evidence: string;
    value: string;
    sim: number;
    cos: number;
    credited: boolean;
  }[];
  /** Gold decisions with an evidence line. */
  gold: number;
  /** Pass 1 span covers the evidence line. */
  candidate: number;
  /** A fact of kind decision (any verdict) cites a span covering the line. Greedy in gold order (diagnostic, not a matching). */
  keptAsDecision: number;
  /** ... and its verification verdict is ok. */
  keptOk: number;
  /** Credited by the original scorer (embedding match, citation check, fact check, one-to-one). */
  originalCredited: number;
  /**
   * Span coverage, NOT semantic decision recall: a kept ok decision, used for one gold decision only,
   * whose span covers the evidence line and whose claim holds the reference value (any claim passes
   * when the reference has no value). It cannot tell whether the claim means the right thing.
   */
  spanCovered: number;
  /**
   * As spanCovered, and at least 70% of the claim's content stems occur in the annotated reference text.
   * Lexical containment, so a short correct claim is not penalised for the long reference. Still not semantic recall.
   */
  spanContained: number;
  /** Why kept, ok decisions were not credited by the original scorer. */
  notCredited: {
    claimTextBelowTau: number;
    citationNotSupported: number;
    otherFactCheckOrAssignment: number;
  };
  /** Kept decision facts whose topic equals the topic of the gold decision they cover. */
  topicRight: number;
  /** Per kept decision fact, numbers only: [factIndex, goldIndexOrMinus1, topicEq, verdictOk, cos, f1ish similarity s, supported, credited (the original scorer paired this fact with this gold)]. */
  rows: [number, number, number, number, number, number, number, number][];
}

/**
 * Where do kept decisions go missing at the scorer? Per kept decision fact: the gold decision whose
 * evidence line its span covers (or the most similar gold decision when none), the similarity to it,
 * whether the citation check passes, and whether the original scorer credited it. Numbers and indices only.
 */
export async function decisionDiag(
  m: AgendaMeeting,
  r: TwoPassResult,
  verdicts: readonly string[],
  pair: readonly number[],
  embed: Embed,
  tau: number,
  opts: { withText?: boolean } = {},
): Promise<DecisionDiag> {
  const p = prepare(m);
  const gold = m.facts
    .map((f, i) => ({ f, i }))
    .filter((x) => x.f.kind === 'decision' && (x.f.line || x.f.evidenceLines?.length));
  const dec = r.facts.map((f, i) => ({ f, i })).filter((x) => x.f.kind === 'decision');
  const vecs = await embed([...dec.map((x) => x.f.text), ...gold.map((x) => x.f.text)]);
  const out: DecisionDiag = {
    gold: gold.length,
    candidate: 0,
    keptAsDecision: 0,
    keptOk: 0,
    originalCredited: 0,
    spanCovered: 0,
    spanContained: 0,
    notCredited: { claimTextBelowTau: 0, citationNotSupported: 0, otherFactCheckOrAssignment: 0 },
    topicRight: 0,
    rows: [],
    texts: [],
  };
  const cite = (c: { from: number; to: number } | null | undefined) =>
    c && c.from >= 1 && c.to <= p.span.length
      ? { first: p.span[c.from - 1]!.first, last: p.span[c.to - 1]!.last }
      : null;
  const supp = (x: { f: (typeof dec)[number]['f'] }): boolean =>
    citationSupported(x.f.text, cite(x.f.cite), p.words as Word[]);
  const used = new Set<number>();
  gold.forEach((g, gk) => {
    const evidenceLines = g.f.evidenceLines ?? [g.f.line!];
    const coversEvidence = (span: { from: number; to: number }): boolean =>
      evidenceLines.some((line) => span.from <= line && line <= span.to);
    if (r.candidates.some(coversEvidence)) out.candidate += 1;
    // Prefer the best eligible covering claim (ok, holds the value, contained) so an earlier weaker claim does
    // not use up the one that qualifies. Still greedy in gold order, so counts are a diagnostic, not a matching.
    const rank = (x: (typeof dec)[number]): number => {
      if (verdicts[x.i] !== 'ok') return 0;
      const valueOk =
        !g.f.value || numbersOf(g.f.value).every((n) => numbersOf(x.f.text).includes(n));
      if (!valueOk) return 1;
      return containment(x.f.text, g.f.text) >= 0.7 ? 3 : 2;
    };
    let cover: (typeof dec)[number] | undefined;
    for (const x of dec) {
      if (used.has(x.i) || x.f.resolved || !x.f.cite || !coversEvidence(x.f.cite)) continue;
      if (!cover || rank(x) > rank(cover)) cover = x;
    }
    if (!cover) return;
    used.add(cover.i);
    out.keptAsDecision += 1;
    const ok = verdicts[cover.i] === 'ok';
    if (cover.f.topic === g.f.topic) out.topicRight += 1;
    if (!ok) return;
    out.keptOk += 1;
    const vi = dec.indexOf(cover);
    const cos = dot(vecs[vi]!, vecs[dec.length + gk]!);
    const s = similarity(cos, cover.f.text, g.f.text);
    const valueOk =
      !g.f.value || numbersOf(g.f.value).every((n) => numbersOf(cover.f.text).includes(n));
    if (valueOk) out.spanCovered += 1;
    if (valueOk && containment(cover.f.text, g.f.text) >= 0.7) out.spanContained += 1;
    if (pair[g.i]! >= 0) out.originalCredited += 1;
    else if (s < tau) out.notCredited.claimTextBelowTau += 1;
    else if (!supp(cover)) out.notCredited.citationNotSupported += 1;
    else out.notCredited.otherFactCheckOrAssignment += 1;
    out.rows.push([
      cover.i,
      g.i,
      cover.f.topic === g.f.topic ? 1 : 0,
      1,
      +cos.toFixed(3),
      +s.toFixed(3),
      supp(cover) ? 1 : 0,
      pair[g.i] === cover.i ? 1 : 0,
    ]);
    if (opts.withText)
      out.texts.push({
        claim: cover.f.text,
        reference: g.f.text,
        evidence: m.lines[evidenceLines[0]! - 1]?.text ?? '',
        value: g.f.value ?? '',
        sim: +s.toFixed(3),
        cos: +cos.toFixed(3),
        credited: pair[g.i] === cover.i,
      });
  });
  return out;
}

/**
 * Text diagnostics (claim, reference, evidence) are allowed only on invented meetings, with an explicit
 * flag, and only when results are written to a file outside any git checkout. Throws otherwise.
 */
/** Throws when `out` is missing or inside a git checkout, so claim and evidence text never lands in git. */
export function assertOutsideGit(out: string | undefined): void {
  if (!out) throw new Error('text diagnostics need --out outside the repository');
  // Resolve symlinks on the nearest existing ancestor, so a link that points into a checkout is caught.
  let dir = dirname(resolve(out));
  while (!existsSync(dir) && dirname(dir) !== dir) dir = dirname(dir);
  dir = realpathSync(dir);
  for (;;) {
    if (existsSync(join(dir, '.git')))
      throw new Error('text diagnostics output is inside a git checkout');
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
}

/**
 * Write a result file that may carry text. Checks the destination first (outside git, leaf is not a link,
 * dangling or not), then writes a new temporary file and renames it over the target, so a link at the
 * target is replaced rather than followed.
 */
export function safeWriteFile(out: string, data: string): void {
  assertOutsideGit(out);
  mkdirSync(dirname(resolve(out)), { recursive: true });
  assertOutsideGit(out);
  let leaf: ReturnType<typeof lstatSync> | null = null;
  try {
    leaf = lstatSync(out);
  } catch {
    /* does not exist yet */
  }
  if (leaf && !leaf.isFile()) throw new Error('E_OUT_NOT_PLAIN_FILE');
  const tmp = `${resolve(out)}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, data, { flag: 'wx' });
  renameSync(tmp, out);
}

export function checkTextOptIn(args: { amiIds: readonly string[]; out: string | undefined }): void {
  if (args.amiIds.length > 0) throw new Error('text diagnostics refuse non-synthetic input');
  assertOutsideGit(args.out);
}

/** Per-meeting gate: only invented meetings (label from the synthetic generator) may carry text. */
export const textAllowedFor = (flag: boolean, label: string): boolean =>
  flag && label.startsWith('synth-');
