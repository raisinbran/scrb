// Repeat-typo fix, public-data test (docs/plans/repeat-typo-fix-20261208.md, section 5A).
// Runs the exact-form matcher (packages/app-core/src/vocabulary-exact.ts) on saved hint-off decodes.
//
//   python3 scripts/research/repeat_typo_eval.py learn --s2 DIR --ann ANN [--padding FILE]
//   node scripts/research/repeat_typo_apply.mts --s2 DIR --lexicon FILE --phrases FILE
//   python3 scripts/research/repeat_typo_eval.py score --s2 DIR --ann ANN
//
// Reads DIR/repeat/learned.json (forms learned from earlier meetings only), DIR/repeat/exclude/<meeting>.json
// (control terms that occur in that meeting's reference) and DIR/off/<meeting>.json. Writes, under DIR/pass:
//   rt-on/<m>.json, rt-foreign/<m>__<series>.json, rt-synth/<m>__r<k>.json, rt-pad/<m>.json   output words
//   fixes/<kind>-<name>.json                                           retained fixes (vocab_pass_score format)
//   repeat/timing.json        build and match times, suggestions, and under "meta" the guard inputs and
//                             each target's real-mapping count for the large control
// The lexicon is a plain word list and the phrase list holds everyday multiword phrases, one per line,
// used only here (plan 3.3 rule 3 needs both). No audio is read.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { wordsFromDecode, writeWords } from './vocab_pass_apply.mts';
import {
  applyExactFixes,
  buildExactIndex,
  createLexiconGuard,
  findExactFixes,
  normalizeForm,
  normalizeToken,
  type ExactWord,
  type LearnedTerm,
} from '../../packages/app-core/src/vocabulary-exact.ts';

interface LearnedSeries {
  sources: string[];
  targets: string[];
  terms: { id: string; term: string; forms: string[] }[];
  /** Every real 1 to 4 word mismatch in the source meetings (plan 5A iii); absent in older files. */
  mismatches?: string[];
}
interface Learned {
  series: Record<string, LearnedSeries>;
  /** Mismatches of source series that have no named-term form; they are never targets (plan 5A iii). */
  mismatchOnly?: Record<string, string[]>;
  /** Invented forms (not real words), run as a separate arm; they never count toward the large control. */
  padding: string[];
}

/** Small seeded generator, so the synthetic control can be rebuilt. */
export function seeded(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const toTerms = (
  list: LearnedSeries['terms'],
  drop: ReadonlySet<string> = new Set(),
): LearnedTerm[] =>
  list
    .filter((t) => !drop.has(t.term.toLowerCase()))
    .map((t) => ({
      id: t.id,
      term: t.term,
      enabled: true,
      forms: t.forms.map((text) => ({ text })),
    }));

/** The large control after exclusions: rounds of terms, and the distinct real mappings they hold. */
export interface SyntheticControl {
  rounds: LearnedTerm[][];
  realMappings: number;
}

/**
 * The large control (plan 5A iii): real learned forms of the other series, each paired with a term of a
 * different series. Terms in `drop` (they occur in the target's reference) are never used. One round
 * gives every form one term, since a form tied to two terms is a conflict that never fixes; further
 * rounds pair the forms with new terms until `minMappings` distinct form-to-term mappings exist.
 * Invented padding forms are never counted here. Returns fewer mappings than `minMappings` when the
 * real forms cannot reach it; the caller records that as a coverage shortfall.
 */
export function syntheticControl(
  learned: Learned,
  exceptSeries: string,
  seed: number,
  drop: ReadonlySet<string> = new Set(),
  minMappings = 1000,
): SyntheticControl {
  const rand = seeded(seed);
  const other = Object.entries(learned.series).filter(([name]) => name !== exceptSeries);
  const pool = other.flatMap(([, s]) =>
    s.terms.filter((t) => !drop.has(t.term.toLowerCase())).map((t) => ({ id: t.id, term: t.term })),
  );
  // Distinct real forms, each with the terms it was learned for (never paired back to them).
  const owners = new Map<string, Set<string>>();
  for (const [, s] of other)
    for (const t of s.terms)
      for (const f of t.forms) owners.set(f, (owners.get(f) ?? new Set()).add(t.id));
  // Real mismatches that were not heard for any named term belong to no term, so any term may be paired.
  for (const [, s] of other)
    for (const f of s.mismatches ?? []) if (!owners.has(f)) owners.set(f, new Set());
  for (const [name, forms] of Object.entries(learned.mismatchOnly ?? {}))
    if (name !== exceptSeries) for (const f of forms) if (!owners.has(f)) owners.set(f, new Set());
  const used = new Map<string, Set<string>>();
  const rounds: LearnedTerm[][] = [];
  let realMappings = 0;
  while (realMappings < minMappings) {
    const byTerm = new Map<string, LearnedTerm>();
    for (const [form, own] of owners) {
      const taken = used.get(form) ?? new Set<string>();
      const free = pool.filter((t) => !own.has(t.id) && !taken.has(t.id));
      if (free.length === 0) continue;
      const pick = free[Math.floor(rand() * free.length)] as { id: string; term: string };
      used.set(form, taken.add(pick.id));
      const entry = byTerm.get(pick.id) ?? {
        id: pick.id,
        term: pick.term,
        enabled: true,
        forms: [],
      };
      (entry.forms as { text: string }[]).push({ text: form });
      byTerm.set(pick.id, entry);
      realMappings += 1;
    }
    if (byTerm.size === 0) break; // every form is paired with every other term already
    rounds.push([...byTerm.values()]);
  }
  return { rounds, realMappings };
}

/** Invented padding forms paired with random other-series terms: a separate arm, never part of the count. */
export function paddingTerms(learned: Learned, exceptSeries: string, seed: number): LearnedTerm[] {
  const rand = seeded(seed);
  const pool = Object.entries(learned.series)
    .filter(([name]) => name !== exceptSeries)
    .flatMap(([, s]) => s.terms.map((t) => ({ id: t.id, term: t.term })));
  const byTerm = new Map<string, LearnedTerm>();
  if (pool.length === 0) return [];
  for (const form of learned.padding) {
    const pick = pool[Math.floor(rand() * pool.length)] as { id: string; term: string };
    const entry = byTerm.get(pick.id) ?? { id: pick.id, term: pick.term, enabled: true, forms: [] };
    (entry.forms as { text: string }[]).push({ text: form });
    byTerm.set(pick.id, entry);
  }
  return [...byTerm.values()];
}

/** Everyday multiword phrases, one per line; null when the file holds none (fail closed). */
export function phraseGuard(text: string): ((tokens: readonly string[]) => boolean) | null {
  const phrases = new Set(
    text
      .split(/\r?\n/)
      .map((l) => normalizeForm(l).join(' '))
      .filter((l) => l.includes(' ')),
  );
  if (phrases.size === 0) return null;
  return (tokens) => phrases.has(tokens.map(normalizeToken).join(' '));
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

function main() {
  const args = process.argv.slice(2);
  const arg = (name: string) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const s2 = arg('--s2');
  const lexiconFile = arg('--lexicon');
  const phrasesFile = arg('--phrases');
  if (!s2 || !lexiconFile || !phrasesFile)
    throw new Error('usage: --s2 DIR --lexicon FILE --phrases FILE');
  const lexiconText = readFileSync(lexiconFile, 'utf8');
  const phrasesText = readFileSync(phrasesFile, 'utf8');
  const lexicon = createLexiconGuard(lexiconText.split(/\r?\n/));
  if (!lexicon) {
    console.error('E_LEXICON_INVALID: the word list is empty or too small; nothing was run');
    process.exit(3);
  }
  const isPhrase = phraseGuard(phrasesText);
  if (!isPhrase) {
    console.error('E_PHRASES_INVALID: the phrase list holds no multiword phrase; nothing was run');
    process.exit(3);
  }
  const guard = { ...lexicon, isPhrase };
  const learned = JSON.parse(readFileSync(join(s2, 'repeat', 'learned.json'), 'utf8')) as Learned;
  for (const d of ['rt-on', 'rt-foreign', 'rt-synth', 'rt-pad', 'fixes', 'words'])
    mkdirSync(join(s2, 'pass', d), { recursive: true });
  const meta = {
    lexiconSha256: sha256(lexiconText),
    phrasesSha256: sha256(phrasesText),
    phrases: phrasesText.split(/\r?\n/).filter((l) => normalizeForm(l).length > 1).length,
    synthetic: {} as Record<string, { rounds: number; realMappings: number }>,
  };
  const timing: Record<string, unknown> = { meta };

  const run = (kind: string, name: string, words: ExactWord[], terms: LearnedTerm[]) => {
    const t0 = performance.now();
    const index = buildExactIndex(terms, guard);
    const t1 = performance.now();
    const r = findExactFixes(words, index);
    const t2 = performance.now();
    writeWords(join(s2, 'pass', kind, `${name}.json`), applyExactFixes(words, r.fixes));
    writeFileSync(
      join(s2, 'pass', 'fixes', `${kind}-${name}.json`),
      JSON.stringify(
        r.fixes.map((f) => ({
          start: f.start,
          end: f.end,
          from: words.slice(f.start, f.end).map((w) => w.text),
          replacement: f.replacement,
          form: f.form,
        })),
      ),
    );
    const reasons: Record<string, number> = {};
    for (const s of r.suggestions) reasons[s.reason] = (reasons[s.reason] ?? 0) + 1;
    timing[`${kind}:${name}`] = {
      forms: terms.reduce((n, t) => n + t.forms.length, 0),
      fixes: r.fixes.length,
      suggestions: r.suggestions.length,
      suggestionReasons: reasons,
      buildMs: Math.round(t1 - t0),
      matchMs: Math.round((t2 - t1) * 10) / 10,
    };
  };

  for (const [series, info] of Object.entries(learned.series)) {
    for (const m of info.targets) {
      const words: ExactWord[] = wordsFromDecode(
        readFileSync(join(s2, 'off', `${m}.json`), 'utf8'),
      ).map((w) => ({ text: w.text, startMs: w.startMs, endMs: w.endMs }));
      // Same baseline the Python scorer verifies; never overwrite the file the confidence analysis wrote.
      const wordsFile = join(s2, 'pass', 'words', `${m}.json`);
      if (!existsSync(wordsFile))
        writeWords(
          wordsFile,
          words.map((w) => ({ text: w.text })),
        );
      const excludeFile = join(s2, 'repeat', 'exclude', `${m}.json`);
      const drop = new Set<string>(
        existsSync(excludeFile) ? (JSON.parse(readFileSync(excludeFile, 'utf8')) as string[]) : [],
      );
      run('rt-on', m, words, toTerms(info.terms));
      for (const [other, o] of Object.entries(learned.series)) {
        if (other === series) continue;
        run('rt-foreign', `${m}__${other}`, words, toTerms(o.terms, drop));
      }
      const synth = syntheticControl(learned, series, 20261208, drop);
      meta.synthetic[m] = { rounds: synth.rounds.length, realMappings: synth.realMappings };
      synth.rounds.forEach((terms, k) => run('rt-synth', `${m}__r${k}`, words, terms));
      if (learned.padding.length > 0)
        run(
          'rt-pad',
          m,
          words,
          toTerms(
            paddingTerms(learned, series, 20261208).map((t) => ({
              id: t.id,
              term: t.term,
              forms: t.forms.map((f) => f.text),
            })),
            drop,
          ),
        );
    }
  }
  writeFileSync(join(s2, 'repeat', 'timing.json'), JSON.stringify(timing, null, 1));
  console.log(
    `ran ${Object.keys(timing).length} arms; timing in ${join(s2, 'repeat', 'timing.json')}`,
  );
}

// Compare as file URLs: on Windows argv[1] is a drive path, not a file:// URL.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
