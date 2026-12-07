/**
 * Slice 1 of the vocabulary correction pass (docs/plans/vocabulary-correction-pass-20261128.md).
 * A pure matcher: given recognized words with confidence and the user's terms, it lists spans that
 * sound and are spelled like exactly one term. It never deletes or adds speech and is not wired
 * into the final pass or import.
 */

/** The pass is off: nothing calls it until the evaluation (slice 2) passes. */
export const VOCABULARY_PASS_ENABLED = false;

/**
 * Starting values, fixed here before any scored run. Calibration data may move `tLow` and `tHard`;
 * held-out data never does.
 */
export const VOCABULARY_THRESHOLDS = {
  /** A span is a candidate only if its least certain word is below this. */
  tLow: 0.6,
  /** A word at or above this is never touched. */
  tHard: 0.85,
  /** Smallest spelling similarity, 0 to 1. */
  spellingMin: 0.7,
  /** Smallest combined score to accept a term. */
  accept: 0.8,
  /** The best term must beat any other term by this much. */
  margin: 0.1,
  /** Largest silence between two words of one span. */
  gapMs: 500,
  /** Terms shorter than this (letters) match only through a learned misheard form. */
  fuzzyMinLetters: 4,
  /** Keys shorter than this must match exactly; longer keys may differ by one edit. */
  soundEditMinKey: 6,
  /** Most words in one span. */
  maxSpanWords: 4,
};
export type VocabularyThresholds = typeof VOCABULARY_THRESHOLDS;

export interface MatcherTerm {
  id: string;
  term: string;
  /** Spellings the engine produced for this term that the user corrected, learned earlier. */
  misheard?: readonly string[];
}

export interface MatcherWord {
  text: string;
  startMs: number;
  endMs: number;
  /** Mean token probability, 0 to 1. */
  confidence: number;
  /** Words of different tracks never join one span; leave unset when there is one track. */
  track?: string;
  /** A word in a user correction, a prior pass fix or a speaker edit is never changed. */
  frozen?: boolean;
}

export interface VocabularyFix {
  /** First word index of the span. */
  start: number;
  /** One past the last word index. */
  end: number;
  termId: string;
  /** Text for the whole span, with its punctuation and casing. */
  replacement: string;
  score: number;
  rule: 'fuzzy' | 'misheard';
}

interface Entry {
  id: string;
  /** Stored spelling. */
  text: string;
  /** Letters and digits only, lower case, no spaces. */
  joined: string;
  key: string;
  words: number;
}

export interface VocabularyIndex {
  entries: Entry[];
  /** Phonetic key to the entries with it. */
  byKey: Map<string, Entry[]>;
  /** Each one-letter deletion of a key to the entries whose key it came from. */
  byDeletion: Map<string, Entry[]>;
  /** Normalized misheard form to the entries it was learned for. */
  byMisheard: Map<string, Entry[]>;
  /** Normalized spelling to the entries, to leave a span that already is a term alone. */
  byJoined: Map<string, Entry[]>;
  commonWords: ReadonlySet<string>;
  maxTermWords: number;
}

/** Lower case, accents removed, letters and digits only. */
export function normalizeLetters(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('en-US')
    .replace(/[^\p{L}\p{N}]/gu, '');
}

/**
 * A small English sound key: similar-sounding spellings share it. Vowels after the first letter
 * are dropped, doubled sounds merge, and common spellings of one sound map to one letter.
 */
export function phoneticKey(text: string): string {
  let s = normalizeLetters(text);
  if (s === '') return '';
  s = s
    .replace(/^(kn|gn|pn|wr)/, (m) => m.slice(1))
    .replace(/^x/, 's')
    .replace(/ph/g, 'f')
    .replace(/sch/g, 'sk')
    .replace(/ck/g, 'k')
    .replace(/dg/g, 'j')
    .replace(/sh|ch|tch/g, 'X')
    .replace(/th/g, 't')
    .replace(/x/g, 'ks')
    .replace(/q/g, 'k')
    .replace(/c(?=[eiy])/g, 's')
    .replace(/g(?=[eiy])/g, 'j')
    .replace(/[cz]/g, (c) => (c === 'c' ? 'k' : 's'))
    .replace(/v/g, 'f');
  let key = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i] as string;
    const vowel = 'aeiouyhw'.includes(c);
    if (vowel) {
      if (i === 0) key += 'a';
      continue;
    }
    if (key.endsWith(c)) continue;
    key += c;
  }
  return key;
}

/** Edits to turn `a` into `b`: insert, delete, replace or swap two neighbours (optimal alignment). */
export function editDistance(a: string, b: string): number {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const d: number[][] = Array.from({ length: rows }, () => new Array<number>(cols).fill(0));
  for (let i = 0; i < rows; i++) (d[i] as number[])[0] = i;
  for (let j = 0; j < cols; j++) (d[0] as number[])[j] = j;
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(
        (d[i - 1] as number[])[j]! + 1,
        (d[i] as number[])[j - 1]! + 1,
        (d[i - 1] as number[])[j - 1]! + cost,
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        best = Math.min(best, (d[i - 2] as number[])[j - 2]! + 1);
      }
      (d[i] as number[])[j] = best;
    }
  }
  return (d[a.length] as number[])[b.length] as number;
}

const similarity = (a: string, b: string): number =>
  a === '' && b === '' ? 1 : 1 - editDistance(a, b) / Math.max(a.length, b.length);

function deletions(key: string): string[] {
  const out = new Set<string>();
  for (let i = 0; i < key.length; i++) out.add(key.slice(0, i) + key.slice(i + 1));
  return [...out];
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) {
    if (!list.includes(value)) list.push(value);
  } else map.set(key, [value]);
}

/**
 * Built once per job. `commonWords` holds ordinary words (lower case) that a learned misheard
 * form must never be allowed to turn into a term; its source is decided with slice 2.
 */
export function buildVocabularyIndex(
  terms: readonly MatcherTerm[],
  commonWords: ReadonlySet<string> = new Set(),
): VocabularyIndex {
  const index: VocabularyIndex = {
    entries: [],
    byKey: new Map(),
    byDeletion: new Map(),
    byMisheard: new Map(),
    byJoined: new Map(),
    commonWords: new Set([...commonWords].map(normalizeLetters)),
    maxTermWords: 1,
  };
  const seen = new Set<string>();
  for (const item of terms) {
    const text = item.term.normalize('NFC').trim().replace(/\s+/g, ' ');
    const joined = normalizeLetters(text);
    if (joined === '' || seen.has(item.id)) continue;
    seen.add(item.id);
    const entry: Entry = {
      id: item.id,
      text,
      joined,
      key: phoneticKey(text),
      words: text.split(' ').length,
    };
    index.entries.push(entry);
    index.maxTermWords = Math.max(index.maxTermWords, entry.words);
    push(index.byJoined, joined, entry);
    if (joined.length >= VOCABULARY_THRESHOLDS.fuzzyMinLetters) {
      push(index.byKey, entry.key, entry);
      for (const d of deletions(entry.key)) push(index.byDeletion, d, entry);
    }
    for (const form of item.misheard ?? []) {
      // A learned form of several words needs spans that long.
      index.maxTermWords = Math.max(index.maxTermWords, form.trim().split(/\s+/).length);
      const normalized = normalizeLetters(form);
      if (normalized !== '' && normalized !== joined) push(index.byMisheard, normalized, entry);
    }
  }
  return index;
}

/** Terms whose key is within one edit of `key` (candidates only; the caller still scores them). */
function candidates(index: VocabularyIndex, key: string): Entry[] {
  const found = new Set<Entry>();
  for (const e of index.byKey.get(key) ?? []) found.add(e);
  for (const e of index.byDeletion.get(key) ?? []) found.add(e);
  for (const d of deletions(key)) {
    for (const e of index.byKey.get(d) ?? []) found.add(e);
    for (const e of index.byDeletion.get(d) ?? []) found.add(e);
  }
  return [...found];
}

interface Scored {
  entry: Entry;
  score: number;
  /** How many letters of the span's end were read as a plural ending (0, 1 or 2). */
  suffixLength: number;
}

const SUFFIXES = ['es', 's'];

/** The ways to read a span: as it is, and without a plural ending. */
function readings(joined: string): { text: string; suffixLength: number }[] {
  const out = [{ text: joined, suffixLength: 0 }];
  for (const suffix of SUFFIXES) {
    if (joined.length > suffix.length + 2 && joined.endsWith(suffix)) {
      out.push({ text: joined.slice(0, -suffix.length), suffixLength: suffix.length });
    }
  }
  return out;
}

function scoreTerms(
  index: VocabularyIndex,
  joined: string,
  t: VocabularyThresholds,
): Map<Entry, Scored> {
  const best = new Map<Entry, Scored>();
  for (const reading of readings(joined)) {
    const key = phoneticKey(reading.text);
    if (key === '') continue;
    for (const entry of candidates(index, key)) {
      // A term ending in the ending is matched whole, never with the ending taken off.
      if (reading.suffixLength > 0 && entry.joined.endsWith(joined.slice(-reading.suffixLength))) {
        continue;
      }
      const soundEdits = editDistance(key, entry.key);
      const allowed = Math.min(key.length, entry.key.length) < t.soundEditMinKey ? 0 : 1;
      if (soundEdits > allowed) continue;
      const spelling = similarity(reading.text, entry.joined);
      if (spelling < t.spellingMin) continue;
      const sound = 1 - soundEdits / Math.max(key.length, entry.key.length);
      const score = (spelling + sound) / 2;
      const before = best.get(entry);
      if (!before || score > before.score) {
        best.set(entry, { entry, score, suffixLength: reading.suffixLength });
      }
    }
  }
  return best;
}

const LEADING = /^[^\p{L}\p{N}]*/u;
const TRAILING = /[^\p{L}\p{N}]*$/u;
/** A possessive ending as written, straight or curly apostrophe, at the end of a word. */
const POSSESSIVE = /(?:['\u2019]s|s['\u2019])$/iu;

interface Heard {
  /** Letters of the span, without punctuation or a possessive ending. */
  joined: string;
  lead: string;
  trail: string;
  /** The possessive ending exactly as written, or an empty string. */
  possessive: string;
  /** The last word's letters before any possessive ending, to read a plural ending from. */
  lastLetters: string;
  firstCapitalized: boolean;
}

function hear(words: readonly MatcherWord[]): Heard {
  const first = words[0]?.text ?? '';
  const last = words[words.length - 1]?.text ?? '';
  const lead = LEADING.exec(first)?.[0] ?? '';
  const trail = TRAILING.exec(last)?.[0] ?? '';
  const core = last.slice(0, last.length - trail.length);
  const possessive = POSSESSIVE.exec(core)?.[0] ?? '';
  const lastCore = core.slice(0, core.length - possessive.length);
  const front = words.slice(0, -1).map((w) => w.text);
  return {
    joined: normalizeLetters([...front, lastCore].join('')),
    lead,
    trail,
    possessive,
    lastLetters: normalizeLetters(lastCore),
    firstCapitalized: /^\p{Lu}/u.test(first.slice(lead.length)),
  };
}

function compose(heard: Heard, entry: Entry, suffixLength: number): string {
  let text = entry.text;
  // A term written in lower case takes a capital where the heard word had one (sentence start).
  if (heard.firstCapitalized && text === text.toLocaleLowerCase('en-US')) {
    text = text.charAt(0).toLocaleUpperCase('en-US') + text.slice(1);
  }
  const ending = suffixLength > 0 ? heard.lastLetters.slice(-suffixLength) : '';
  return `${heard.lead}${text}${ending}${heard.possessive}${heard.trail}`;
}

type Choice = { entry: Entry; suffixLength: number; score: number; rule: 'fuzzy' | 'misheard' };

/** The one term a span reads as, or null when it reads as none or is ambiguous. */
function choose(heard: Heard, index: VocabularyIndex, t: VocabularyThresholds): Choice | null {
  const { joined } = heard;
  if (joined === '') return null;
  const exact = index.byJoined.get(joined);
  if (exact)
    return exact.length === 1
      ? { entry: exact[0] as Entry, suffixLength: 0, score: 1, rule: 'fuzzy' }
      : null;
  // A learned form of an ordinary word or phrase is not trusted on its own; it must also pass
  // the similarity rules below.
  const learned = index.byMisheard.get(joined);
  if (learned) {
    // A form learned for two terms is ambiguous whether or not it is a common phrase.
    if (learned.length !== 1) return null;
    if (!index.commonWords.has(joined)) {
      return { entry: learned[0] as Entry, suffixLength: 0, score: 1, rule: 'misheard' };
    }
  }
  const scored = [...scoreTerms(index, joined, t).values()].sort((a, b) => b.score - a.score);
  const top = scored[0];
  if (!top || top.score < t.accept) return null;
  const rival = scored[1];
  if (rival && top.score - rival.score < t.margin) return null;
  return { entry: top.entry, suffixLength: top.suffixLength, score: top.score, rule: 'fuzzy' };
}

function decide(
  words: readonly MatcherWord[],
  index: VocabularyIndex,
  t: VocabularyThresholds,
): VocabularyFix | null {
  const heard = hear(words);
  const choice = choose(heard, index, t);
  if (!choice) return null;
  // Every word must matter: if any shorter run of these words reads as well (or is a term
  // itself), the extra words are independent speech and are left alone.
  for (let from = 0; from < words.length; from++) {
    for (let to = from + 1; to <= words.length; to++) {
      if (to - from === words.length) continue;
      const part = hear(words.slice(from, to));
      // An exact term counts even when two terms share its spelling and none can be chosen.
      if (index.byJoined.has(part.joined)) return null;
      const shorter = choose(part, index, t);
      if (shorter && shorter.score >= choice.score - 1e-9) return null;
    }
  }
  const replacement = compose(heard, choice.entry, choice.suffixLength);
  // Nothing to change: the words already read exactly so.
  if (replacement === words.map((w) => w.text).join(' ')) return null;
  return {
    start: 0,
    end: 0,
    termId: choice.entry.id,
    replacement,
    score: Math.round(choice.score * 1000) / 1000,
    rule: choice.rule,
  };
}

/**
 * Fixes for spans of 1 to `maxSpanWords` adjacent words that the engine was unsure about. Spans
 * never overlap; longer spans are tried first at each position. Words must be from one track.
 */
export function findVocabularyFixes(
  words: readonly MatcherWord[],
  index: VocabularyIndex,
  thresholds: VocabularyThresholds = VOCABULARY_THRESHOLDS,
): VocabularyFix[] {
  const t = thresholds;
  const longest = Math.min(t.maxSpanWords, index.maxTermWords + 1);
  const fixes: VocabularyFix[] = [];
  let i = 0;
  while (i < words.length) {
    let fix: VocabularyFix | null = null;
    let length = 0;
    for (let n = Math.min(longest, words.length - i); n >= 1 && !fix; n--) {
      const span = words.slice(i, i + n);
      if (!eligible(span, t)) continue;
      fix = decide(span, index, t);
      length = n;
    }
    if (fix) {
      fixes.push({ ...fix, start: i, end: i + length });
      i += length;
    } else i += 1;
  }
  return fixes;
}

/** The confidence gate, the gap rule, the frozen rule and the same-track rule (plan section 1). */
function eligible(span: readonly MatcherWord[], t: VocabularyThresholds): boolean {
  let lowest = 1;
  for (let k = 0; k < span.length; k++) {
    const w = span[k] as MatcherWord;
    if (w.frozen || w.confidence >= t.tHard) return false;
    lowest = Math.min(lowest, w.confidence);
    const next = span[k + 1];
    if (next && (next.startMs - w.endMs >= t.gapMs || next.track !== w.track)) return false;
  }
  return lowest < t.tLow;
}

/** Applies fixes to a copy: each span becomes one word that the engine is now sure of. */
export function applyVocabularyFixes(
  words: readonly MatcherWord[],
  fixes: readonly VocabularyFix[],
): MatcherWord[] {
  const out: MatcherWord[] = [];
  let i = 0;
  for (const fix of fixes) {
    while (i < fix.start) out.push(words[i++] as MatcherWord);
    const first = words[fix.start] as MatcherWord;
    const last = words[fix.end - 1] as MatcherWord;
    out.push({ text: fix.replacement, startMs: first.startMs, endMs: last.endMs, confidence: 1 });
    i = fix.end;
  }
  while (i < words.length) out.push(words[i++] as MatcherWord);
  return out;
}
