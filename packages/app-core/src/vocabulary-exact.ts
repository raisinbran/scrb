/**
 * Slice 1 of the repeat-typo fix (docs/plans/repeat-typo-fix-20261208.md). A pure exact-form matcher:
 * given recognized words and the spellings the user has already taught the app ("this spelling means
 * that term"), it lists the spans it may fix by itself and the spans it only offers as suggestions.
 * It compares literal token sequences, has no confidence gate, never guesses, and is not wired into the
 * final pass or import.
 */

/** Off: nothing calls the matcher until slice 2 is approved. */
export const REPEAT_TYPO_FIX_ENABLED = false;

export const EXACT_FORM_LIMITS = {
  /** Most tokens in one form. */
  maxTokens: 4,
  /** Largest silence between two tokens of one span (exclusive). */
  gapMs: 500,
  /** A stored rejection and a new candidate are the same occurrence within this distance. */
  relocationMs: 500,
  /** Rejection start times are stored rounded to this. */
  keyRoundMs: 250,
  /** A form rejected on this many distinct occurrences stops fixing automatically. */
  formRejectionLimit: 2,
};

export interface ExactWord {
  text: string;
  startMs: number;
  endMs: number;
  /** Words of different tracks never join one span; leave unset when there is one track. */
  track?: string;
  /** A word in a user correction, a prior fix or a speaker edit is never used. */
  frozen?: boolean;
}

export interface LearnedTerm {
  id: string;
  /** The stored spelling, which replaces the form. */
  term: string;
  enabled: boolean;
  /** Accepted learned forms, as the user typed or saved them. */
  forms: readonly LearnedForm[];
}

export interface LearnedForm {
  text: string;
  /** The user declared the form's words their own: only the lexical rule is overridden. */
  optIn?: boolean;
  /** Distinct occurrences the user has rejected for this form, across meetings. */
  rejectedOccurrences?: number;
}

/** The broad licensed lexicon; slice 1 only fixes the interface and a loader for a word list. */
export interface LexiconGuard {
  /** `alone` is true when the token is the whole form, not one word of several. */
  isWord(token: string, alone?: boolean): boolean;
  /** Optional: true when the whole token sequence is an everyday phrase (checked after the words). */
  isPhrase?(tokens: readonly string[]): boolean;
}

/** One stored rejection: the user undid an automatic fix here. */
export interface OccurrenceKey {
  track: string;
  /** The normalized literal form. */
  form: string;
  /** Start of the first token, rounded to `keyRoundMs`. */
  startMs: number;
}

export type BlockedReason = 'ambiguous-form' | 'equals-term';
export type SuggestionReason =
  | 'real-word'
  | 'mixed'
  | 'no-lexicon'
  | 'overlap'
  | 'form-rejected'
  | 'ambiguous-relocation'
  | 'unresolved-rejection';

export interface ExactFix {
  /** First word index. */
  start: number;
  /** One past the last word index. */
  end: number;
  termId: string;
  replacement: string;
  form: string;
  key: OccurrenceKey;
}

export interface ExactSuggestion {
  start: number;
  end: number;
  termId: string;
  replacement: string;
  form: string;
  reason: SuggestionReason;
}

export interface ExactIndex {
  byForm: ReadonlyMap<string, FormEntry>;
  /** Forms that can neither fix nor be suggested, with the reason. They still block overlapping matches. */
  blocked: ReadonlyMap<string, BlockedReason>;
  /**
   * Token sequences no fix may touch: every enabled term's own spelling (any length) and every blocked
   * form, keyed by first token. They are found in the text independently of fix eligibility.
   */
  blockers: ReadonlyMap<string, readonly (readonly string[])[]>;
  guard: LexiconGuard | null;
  maxTokens: number;
}

interface FormEntry {
  termId: string;
  term: string;
  form: string;
  tokens: string[];
  /** The tokens as saved, with casing, so the guard can see an acronym. Same length as `tokens`. */
  rawTokens: string[];
  optIn: boolean;
  rejectedOccurrences: number;
}

/**
 * NFC, lower case, curly to straight apostrophe, and leading and trailing punctuation trimmed.
 * Inner characters are kept, so "u.s.a" and "usa", or "café" and "cafe", are different tokens.
 */
export function normalizeToken(text: string): string {
  const t = text.normalize('NFC').toLowerCase().replace(/[‘’ʼ]/g, "'");
  return t.replace(/^[^\p{L}\p{N}]+/u, '').replace(/[^\p{L}\p{N}]+$/u, '');
}

export function normalizeForm(text: string): string[] {
  return text
    .split(/\s+/u)
    .map(normalizeToken)
    .filter((t) => t !== '');
}

export function occurrenceKey(
  track: string | undefined,
  form: string,
  startMs: number,
): OccurrenceKey {
  const round = EXACT_FORM_LIMITS.keyRoundMs;
  return { track: track ?? '', form, startMs: Math.round(startMs / round) * round };
}

const SUFFIXES = ['s', 'es', 'ed', 'd', 'ing', 'ly', 'er', 'est', "'s"];

/** Spoken noises, matched by shape so no single spelling has to be listed: hmm, mm, mhm, uh, um, erm, ah. */
const INTERJECTION = /^(?:h?m{1,}|m+h+m+|h?u+h+|u+m+|e+r+m*|a+h+|o+h+|e+h+|h+u+h+|m+h+)$/u;
/** Shortest piece of a compound that must itself be a listed word. */
const COMPOUND_MIN_PART = 3;
/** Unlisted tokens this short are initialisms or fragments, never safe to auto-replace. */
const SHORT_UNLISTED_MAX = 3;

/**
 * A guard over a plain word list, or null when the list is empty or too small to trust (callers then
 * fail closed). In this guard "word" means "never auto-replace". A token is a word if it, or a simple
 * inflection of it (plural, past, -ing, -ly, -er, -est, possessive), is on the list, and also, whatever
 * the list holds, if it is: written in capitals (an acronym, only when the caller passes the original
 * casing), containing a digit, containing an apostrophe (a contraction) or an inner dot (an
 * abbreviation), a spoken interjection such as "hmm", a compound of two listed words ("whiteboard"),
 * or, as a whole one-word form, an unlisted token of three letters or fewer ("dvd", "rsi").
 */
export const LEXICON_MIN_WORDS = 1_000;

export function createLexiconGuard(
  words: Iterable<string>,
  options: { minWords?: number } = {},
): LexiconGuard | null {
  const set = new Set<string>();
  for (const w of words) {
    if (typeof w !== 'string') continue;
    const t = normalizeToken(w);
    if (t !== '') set.add(t);
  }
  // An empty or tiny list would call every token a non-word and let real words through: no guard at all.
  if (set.size < (options.minWords ?? LEXICON_MIN_WORDS)) return null;
  const has = (w: string) => set.has(w);
  const listed = (t: string): boolean => {
    if (has(t)) return true;
    for (const suffix of SUFFIXES) {
      if (!t.endsWith(suffix) || t.length <= suffix.length + 1) continue;
      const root = t.slice(0, -suffix.length);
      if (has(root) || has(`${root}e`)) return true;
      const last = root.at(-1);
      if (root.length > 2 && last === root.at(-2) && has(root.slice(0, -1))) return true;
      if (root.endsWith('i') && has(`${root.slice(0, -1)}y`)) return true;
    }
    return false;
  };
  const compound = (t: string): boolean => {
    for (let i = COMPOUND_MIN_PART; i <= t.length - COMPOUND_MIN_PART; i++) {
      if (listed(t.slice(0, i)) && listed(t.slice(i))) return true;
    }
    return false;
  };
  return {
    isWord(token, alone = false) {
      const t = normalizeToken(token);
      if (t === '') return false;
      // Original casing, when the caller kept it: two or more capitals, with an optional plural or
      // possessive ("DVDs", "RSI's"), is an acronym.
      if (
        /^\p{Lu}{2,}(?:['\u2019]?s|es)?$/u.test(
          token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''),
        )
      )
        return true;
      if (/[\p{N}.']/u.test(t)) return true;
      if (t.split('-').every((part) => INTERJECTION.test(part))) return true;
      if (listed(t)) return true;
      if (alone && t.length <= SHORT_UNLISTED_MAX) return true;
      return compound(t);
    },
  };
}

/**
 * Built once per meeting. Disabled terms are ignored. A form that two terms both learned, or that is
 * the spelling of an enabled term, is blocked: it neither fixes nor is suggested.
 */
export function buildExactIndex(
  terms: readonly LearnedTerm[],
  guard: LexiconGuard | null,
): ExactIndex {
  const enabled = terms.filter((t) => t.enabled);
  const spellings = new Map<string, string>();
  for (const t of enabled) spellings.set(normalizeForm(t.term).join(' '), t.id);
  const found = new Map<string, FormEntry[]>();
  let maxTokens = 1;
  for (const t of enabled) {
    for (const f of t.forms) {
      const tokens = normalizeForm(f.text);
      if (tokens.length === 0 || tokens.length > EXACT_FORM_LIMITS.maxTokens) continue;
      const form = tokens.join(' ');
      maxTokens = Math.max(maxTokens, tokens.length);
      const list = found.get(form) ?? [];
      list.push({
        termId: t.id,
        term: t.term,
        form,
        tokens,
        rawTokens: f.text.split(/\s+/u).filter((t) => normalizeToken(t) !== ''),
        optIn: f.optIn === true,
        rejectedOccurrences: f.rejectedOccurrences ?? 0,
      });
      found.set(form, list);
    }
  }
  const byForm = new Map<string, FormEntry>();
  const blocked = new Map<string, BlockedReason>();
  const blockerTokens: string[][] = [];
  for (const [form, list] of found) {
    // Aliases of one mapping merge so the result never depends on their order: an opt-in needs every
    // alias to agree, and the larger rejection count wins.
    const merged: FormEntry = {
      ...(list[0] as FormEntry),
      // Aliases may differ only in casing; pick one by a fixed order so the result never depends on it.
      rawTokens: list
        .map((e) => e.rawTokens)
        .sort((x, y) => (x.join(' ') < y.join(' ') ? -1 : 1))[0] as string[],
      optIn: list.every((e) => e.optIn),
      rejectedOccurrences: Math.max(...list.map((e) => e.rejectedOccurrences)),
    };
    if (new Set(list.map((e) => e.termId)).size > 1) {
      blocked.set(form, 'ambiguous-form');
      blockerTokens.push(merged.tokens);
    } else if (spellings.has(form)) {
      blocked.set(form, 'equals-term');
      blockerTokens.push(merged.tokens);
    } else byForm.set(form, merged);
  }
  // Every enabled term's own spelling, of any length, is a non-overridable blocker, whether or not it has
  // learned forms: a learned form must never change part of a term that is already right.
  for (const t of enabled) {
    const tokens = normalizeForm(t.term);
    if (tokens.length > 0) blockerTokens.push(tokens);
  }
  const blockers = new Map<string, string[][]>();
  for (const tokens of blockerTokens) {
    const list = blockers.get(tokens[0] as string) ?? [];
    list.push(tokens);
    blockers.set(tokens[0] as string, list);
  }
  return { byForm, blocked, blockers, guard, maxTokens };
}

interface Candidate {
  start: number;
  end: number;
  entry: FormEntry;
  key: OccurrenceKey;
  /** The first token's actual start; relocation compares this, never the rounded key. */
  startMs: number;
  track: string;
  reason: SuggestionReason | null;
}

function lexicalReason(index: ExactIndex, entry: FormEntry): SuggestionReason | null {
  if (!index.guard) return 'no-lexicon'; // fail closed, even with an opt-in
  const guard = index.guard as LexiconGuard;
  const real = entry.rawTokens.filter((t) => guard.isWord(t, entry.rawTokens.length === 1)).length;
  // A phrase guard can mark a sequence of non-words (or a multiword name) as an everyday phrase.
  if (guard.isPhrase?.(entry.tokens) && !entry.optIn) return 'real-word';
  if (real === 0 || entry.optIn) return null;
  return real === entry.tokens.length ? 'real-word' : 'mixed';
}

function spans(words: readonly ExactWord[], index: ExactIndex): Candidate[] {
  const out: Candidate[] = [];
  for (let i = 0; i < words.length; i++) {
    const first = words[i] as ExactWord;
    if (first.frozen) continue;
    let form = '';
    for (let len = 1; len <= index.maxTokens && i + len <= words.length; len++) {
      const w = words[i + len - 1] as ExactWord;
      const prev = words[i + len - 2];
      if (
        w.frozen ||
        (len > 1 &&
          (w.track !== first.track ||
            w.startMs - (prev as ExactWord).endMs >= EXACT_FORM_LIMITS.gapMs))
      )
        break;
      const token = normalizeToken(w.text);
      if (token === '') break;
      form = len === 1 ? token : `${form} ${token}`;
      const entry = index.byForm.get(form);
      if (!entry) continue;
      // Already spelled as the term: nothing to fix or suggest.
      const spelled = words
        .slice(i, i + len)
        .map((x) => x.text)
        .join(' ');
      if (spelled === entry.term) continue;
      out.push({
        start: i,
        end: i + len,
        entry,
        key: occurrenceKey(first.track, form, first.startMs),
        startMs: first.startMs,
        track: first.track ?? '',
        reason: lexicalReason(index, entry),
      });
    }
  }
  return out;
}

interface Span {
  start: number;
  end: number;
}

/**
 * Where protected token sequences sit in the text. Frozen words, gaps and tracks are ignored on purpose:
 * a term that is already right stays protected whatever else is true of its words.
 */
function protectedSpans(words: readonly ExactWord[], index: ExactIndex): Span[] {
  const tokens = words.map((w) => normalizeToken(w.text));
  const out: Span[] = [];
  for (let i = 0; i < tokens.length; i++) {
    for (const seq of index.blockers.get(tokens[i] as string) ?? []) {
      if (i + seq.length > tokens.length) continue;
      if (seq.every((t, k) => tokens[i + k] === t)) out.push({ start: i, end: i + seq.length });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/** True if any protected span overlaps [start, end); protected spans are sorted by start. */
function touchesProtected(
  spans: readonly Span[],
  longest: number,
  start: number,
  end: number,
): boolean {
  let lo = 0;
  let hi = spans.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((spans[mid] as Span).start < start - longest + 1) lo = mid + 1;
    else hi = mid;
  }
  for (let i = lo; i < spans.length && (spans[i] as Span).start < end; i++)
    if ((spans[i] as Span).end > start) return true;
  return false;
}

export interface ExactResult {
  fixes: ExactFix[];
  suggestions: ExactSuggestion[];
}

/**
 * Lists fixes and suggestions for one meeting. `rejections` are the stored keys of automatic fixes the
 * user undid in this meeting. A candidate that cannot be tied to exactly one rejection is never fixed
 * automatically, and neither is any candidate of a form with a rejection that no candidate can be tied to.
 */
export function findExactFixes(
  words: readonly ExactWord[],
  index: ExactIndex,
  rejections: readonly OccurrenceKey[] = [],
): ExactResult {
  const cands = spans(words, index);
  const guarded = protectedSpans(words, index);
  const longest = guarded.reduce((m, g) => Math.max(m, g.end - g.start), 1);
  const overlapping = new Set<Candidate>();
  for (const c of cands) if (touchesProtected(guarded, longest, c.start, c.end)) overlapping.add(c);
  // Sweep in start order: a span only overlaps the few spans that start before it ends.
  const ordered = [...cands].sort((a, b) => a.start - b.start || a.end - b.end);
  for (let i = 0; i < ordered.length; i++) {
    const a = ordered[i] as Candidate;
    for (let j = i + 1; j < ordered.length; j++) {
      const b = ordered[j] as Candidate;
      if (b.start >= a.end) break;
      overlapping.add(a);
      overlapping.add(b);
    }
  }
  const near = (c: Candidate, r: OccurrenceKey) =>
    r.form === c.entry.form &&
    r.track === c.track &&
    Math.abs(c.startMs - r.startMs) <= EXACT_FORM_LIMITS.relocationMs;
  const dropped = new Set<Candidate>();
  const unresolvedForms = new Set<string>();
  for (const r of rejections) {
    const hits = cands.filter((c) => near(c, r));
    if (hits.length === 0) unresolvedForms.add(`${r.track}|${r.form}`);
  }
  const reasons = new Map<Candidate, SuggestionReason>();
  for (const c of cands) {
    const rs = rejections.filter((r) => near(c, r));
    if (rs.length === 1 && cands.filter((o) => near(o, rs[0] as OccurrenceKey)).length === 1) {
      dropped.add(c); // the user undid this exact occurrence
      continue;
    }
    if (rs.length > 0) {
      reasons.set(c, 'ambiguous-relocation');
      continue;
    }
    if (unresolvedForms.has(`${c.track}|${c.entry.form}`)) reasons.set(c, 'unresolved-rejection');
    else if (c.reason) reasons.set(c, c.reason);
    else if (overlapping.has(c)) reasons.set(c, 'overlap');
    else if (c.entry.rejectedOccurrences >= EXACT_FORM_LIMITS.formRejectionLimit)
      reasons.set(c, 'form-rejected');
  }
  const fixes: ExactFix[] = [];
  const suggestions: ExactSuggestion[] = [];
  for (const c of cands) {
    if (dropped.has(c)) continue;
    const reason = reasons.get(c);
    const base = {
      start: c.start,
      end: c.end,
      termId: c.entry.termId,
      replacement: c.entry.term,
      form: c.entry.form,
    };
    if (reason) suggestions.push({ ...base, reason });
    else fixes.push({ ...base, key: c.key });
  }
  return { fixes, suggestions };
}

/** Applies fixes (non-overlapping by construction) the same way the fuzzy matcher's output is applied. */
export function applyExactFixes<W extends ExactWord>(
  words: readonly W[],
  fixes: readonly ExactFix[],
): ExactWord[] {
  const out: ExactWord[] = [];
  let i = 0;
  for (const fix of [...fixes].sort((a, b) => a.start - b.start)) {
    while (i < fix.start) out.push(words[i++] as W);
    const first = words[fix.start] as W;
    const last = words[fix.end - 1] as W;
    const lead = /^[^\p{L}\p{N}]*/u.exec(first.text)?.[0] ?? '';
    const trail = /[^\p{L}\p{N}]*$/u.exec(last.text)?.[0] ?? '';
    out.push({
      text: `${lead}${fix.replacement}${trail}`,
      startMs: first.startMs,
      endMs: last.endMs,
      ...(first.track !== undefined ? { track: first.track } : {}),
    });
    i = fix.end;
  }
  while (i < words.length) out.push(words[i++] as W);
  return out;
}
