// Repeat-typo fix, public-data test (docs/plans/repeat-typo-fix-20261208.md, section 5A).
// Runs the exact-form matcher (packages/app-core/src/vocabulary-exact.ts) on saved hint-off decodes.
//
//   python3 scripts/research/repeat_typo_eval.py learn --s2 DIR --ann ANN [--padding FILE]
//   node scripts/research/repeat_typo_apply.mts --s2 DIR --lexicon FILE
//   python3 scripts/research/repeat_typo_eval.py score --s2 DIR --ann ANN
//
// Reads DIR/repeat/learned.json (forms learned from earlier meetings only), DIR/repeat/exclude/<meeting>.json
// (control terms that occur in that meeting's reference) and DIR/off/<meeting>.json. Writes, under DIR/pass:
//   rt-on/<m>.json, rt-foreign/<m>__<series>.json, rt-synth/<m>.json   output words
//   fixes/<kind>-<name>.json                                           retained fixes (vocab_pass_score format)
//   repeat/timing.json                                                 build and match times, suggestions
// The lexicon is a plain word list, one word per line, used only here. No audio is read.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { wordsFromDecode, writeWords } from './vocab_pass_apply.mts';
import {
  applyExactFixes,
  buildExactIndex,
  createLexiconGuard,
  findExactFixes,
  type ExactWord,
  type LearnedTerm,
} from '../../packages/app-core/src/vocabulary-exact.ts';

interface LearnedSeries {
  sources: string[];
  targets: string[];
  terms: { id: string; term: string; forms: string[] }[];
}
interface Learned {
  series: Record<string, LearnedSeries>;
  /** Invented forms (not real words) paired with random terms for the large control. */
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

/**
 * The large control: every real learned form of the other series, and the invented padding forms, each
 * paired with a random term from a different series. Forms and terms that touch the target are dropped by
 * the caller through `drop`.
 */
export function syntheticTerms(
  learned: Learned,
  exceptSeries: string,
  seed: number,
  minForms = 1000,
): LearnedTerm[] {
  const rand = seeded(seed);
  const pool = Object.entries(learned.series)
    .filter(([name]) => name !== exceptSeries)
    .flatMap(([, s]) => s.terms.map((t) => ({ id: t.id, term: t.term })));
  if (pool.length === 0) return [];
  const forms = [
    ...Object.entries(learned.series)
      .filter(([name]) => name !== exceptSeries)
      .flatMap(([, s]) => s.terms.flatMap((t) => t.forms.map((f) => ({ form: f, own: t.id })))),
    ...learned.padding.map((form) => ({ form, own: '' })),
  ];
  const byTerm = new Map<string, LearnedTerm>();
  for (const { form, own } of forms) {
    let pick = pool[Math.floor(rand() * pool.length)] as { id: string; term: string };
    for (let k = 0; k < 8 && pick.id === own; k++)
      pick = pool[Math.floor(rand() * pool.length)] as { id: string; term: string };
    if (pick.id === own) continue;
    const entry = byTerm.get(pick.id) ?? {
      id: pick.id,
      term: pick.term,
      enabled: true,
      forms: [] as { text: string }[],
    };
    (entry.forms as { text: string }[]).push({ text: form });
    byTerm.set(pick.id, entry);
  }
  const out = [...byTerm.values()];
  if (out.reduce((n, t) => n + t.forms.length, 0) < minForms)
    throw new Error('E_SYNTHETIC_UNDER_MIN: not enough forms and padding for the large control');
  return out;
}

function main() {
  const args = process.argv.slice(2);
  const arg = (name: string) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const s2 = arg('--s2');
  const lexiconFile = arg('--lexicon');
  if (!s2 || !lexiconFile) throw new Error('usage: --s2 DIR --lexicon FILE');
  const guard = createLexiconGuard(readFileSync(lexiconFile, 'utf8').split('\n'));
  if (!guard) {
    console.error('E_LEXICON_INVALID: the word list is empty or too small; nothing was run');
    process.exit(3);
  }
  const learned = JSON.parse(readFileSync(join(s2, 'repeat', 'learned.json'), 'utf8')) as Learned;
  for (const d of ['rt-on', 'rt-foreign', 'rt-synth', 'fixes', 'words'])
    mkdirSync(join(s2, 'pass', d), { recursive: true });
  const timing: Record<string, unknown> = {};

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
      run(
        'rt-synth',
        m,
        words,
        toTerms(
          syntheticTerms(learned, series, 20261208).map((t) => ({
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
