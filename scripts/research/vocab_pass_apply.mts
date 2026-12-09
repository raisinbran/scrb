// Slice 2 of the vocabulary correction pass (docs/plans/vocabulary-correction-pass-20261128.md, section 5).
// Reads the saved hint-off whisper decodes (-ojf) of the Stage 2 evaluation, runs the matcher on them and
// writes pass-on and negative-control outputs in the same shape the Python scorer reads.
//
//   node scripts/research/vocab_pass_apply.mts --s2 DIR [--padding FILE] [--time-only]
//
// DIR holds off/<meeting>.json, terms/<meeting>.json, plan.json (see vocab_stage2.py). Output, under DIR/pass:
//   words/<meeting>.json   hint-off words with per-word confidence ({transcription:[{text,confidence}]})
//   on/<meeting>.json      the meeting's own terms applied
//   neg/<out>.json         another meeting's terms applied (negative control; plan.json "neg")
//   fixes/<name>.json      the retained fixes of each run (span, words replaced, replacement)
//   empty/<meeting>.json   empty term list control (must change nothing)
//   padonly/<meeting>.json only the padding list (--padding: 1,000+ terms, one per line, none a true term)
//   timing.json            index build and match times per run
// Saved decodes that lack per-token probabilities or tokens stop the run (exit 2): re-decode them (batch D).
// No audio is read. Output holds transcript text from public AMI meetings only.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  applyVocabularyFixes,
  buildVocabularyIndex,
  findVocabularyFixes,
  type MatcherWord,
} from '../../packages/app-core/src/vocabulary-matcher.ts';

interface Token {
  text?: string;
  p?: number;
  offsets?: { from?: number; to?: number };
}
interface Segment {
  offsets?: { from?: number; to?: number };
  text?: string;
  tokens?: Token[];
}

/** Words from a whisper -ojf decode: tokens joined where a token has no leading space; mean token probability. */
export function wordsFromDecode(json: string): MatcherWord[] {
  const raw = JSON.parse(json) as { transcription?: Segment[] };
  const words: MatcherWord[] = [];
  let current: { text: string; ps: number[]; from: number; to: number } | null = null;
  const flush = () => {
    if (!current) return;
    const text = current.text.trim();
    if (text && !/^[[(].*[\])]$/.test(text)) {
      const confidence = current.ps.reduce((a, b) => a + b, 0) / Math.max(1, current.ps.length);
      words.push({ text, startMs: current.from, endMs: current.to, confidence });
    }
    current = null;
  };
  for (const seg of raw.transcription ?? []) {
    const segStart = words.length;
    if ((seg.text ?? '').trim() !== '' && !(seg.tokens ?? []).some((t) => (t.text ?? '') !== ''))
      throw new Error('E_DECODE_NO_TOKENS');
    for (const token of seg.tokens ?? []) {
      const text = token.text ?? '';
      if (text === '' || text.startsWith('[_')) continue;
      const from = token.offsets?.from ?? seg.offsets?.from ?? 0;
      const to = token.offsets?.to ?? seg.offsets?.to ?? from;
      if (current === null || text.startsWith(' ')) {
        flush();
        current = { text, ps: [], from, to };
      } else {
        current.text += text;
        current.to = to;
      }
      if (typeof token.p !== 'number' || !Number.isFinite(token.p))
        throw new Error('E_DECODE_NO_PROBABILITY');
      current.ps.push(token.p);
    }
    flush();
    // Same rule as the scorer's parse_hyp: [..] and (..) annotations are not words, even across several words.
    const fromSeg = words.splice(segStart);
    words.push(...stripAnnotations(fromSeg));
  }
  return words;
}

/** Drops [..] and (..) spans from one segment's words, cutting a word that only partly lies in one. */
export function stripAnnotations(words: MatcherWord[]): MatcherWord[] {
  let joined = '';
  const spans = words.map((w) => {
    const from = joined.length;
    joined += `${w.text} `;
    return { from, to: from + w.text.length };
  });
  const removed = new Array<boolean>(joined.length).fill(false);
  for (const m of joined.matchAll(/\[[^\]]*\]|\([^)]*\)/g))
    for (let k = m.index; k < m.index + m[0].length; k++) removed[k] = true;
  const kept: MatcherWord[] = [];
  words.forEach((w, i) => {
    const { from, to } = spans[i] as { from: number; to: number };
    let text = '';
    for (let k = from; k < to; k++) if (!removed[k]) text += joined[k];
    text = text.trim();
    if (text !== '') kept.push(text === w.text ? w : { ...w, text });
  });
  return kept;
}

export const writeWords = (path: string, words: readonly { text: string; confidence?: number }[]) =>
  writeFileSync(
    path,
    JSON.stringify({
      transcription: words.map((w) => ({
        text: w.text,
        ...(w.confidence === undefined ? {} : { confidence: w.confidence }),
      })),
    }),
  );

function main() {
  const args = process.argv.slice(2);
  const arg = (name: string) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const s2 = arg('--s2');
  if (!s2) throw new Error('usage: --s2 DIR [--padding FILE]');
  const paddingFile = arg('--padding');
  const padding = paddingFile
    ? readFileSync(paddingFile, 'utf8')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
    : [];
  const plan = JSON.parse(readFileSync(join(s2, 'plan.json'), 'utf8')) as {
    on: { meeting: string }[];
    neg: { out: string; meeting: string; source: string }[];
  };
  const termsOf = (m: string): string[] =>
    (JSON.parse(readFileSync(join(s2, 'terms', `${m}.json`), 'utf8')) as { terms: string[] }).terms;
  const asTerms = (list: string[], prefix: string) =>
    list.map((term, i) => ({ id: `${prefix}${i}`, term }));
  for (const d of ['words', 'on', 'neg', 'empty', 'padonly', 'fixes'])
    mkdirSync(join(s2, 'pass', d), { recursive: true });

  const decoded = new Map<string, MatcherWord[]>();
  const decode = (m: string) => {
    let words = decoded.get(m);
    if (!words) {
      words = wordsFromDecode(readFileSync(join(s2, 'off', `${m}.json`), 'utf8'));
      decoded.set(m, words);
    }
    return words;
  };
  const timing: Record<string, unknown> = {};
  const apply = (words: MatcherWord[], terms: { id: string; term: string }[]) => {
    const t0 = performance.now();
    const index = buildVocabularyIndex(terms);
    const t1 = performance.now();
    const fixes = findVocabularyFixes(words, index);
    const t2 = performance.now();
    return {
      result: applyVocabularyFixes(words, fixes),
      fixes,
      buildMs: Math.round(t1 - t0),
      matchMs: Math.round(t2 - t1),
    };
  };
  /** Writes the output words and the retained fixes, and returns the timing row. */
  const run = (
    name: string,
    dir: string,
    words: MatcherWord[],
    terms: { id: string; term: string }[],
  ) => {
    const r = apply(words, terms);
    writeWords(join(s2, 'pass', dir, `${name}.json`), r.result);
    writeFileSync(
      join(s2, 'pass', 'fixes', `${dir}-${name}.json`),
      JSON.stringify(
        r.fixes.map((f) => ({
          start: f.start,
          end: f.end,
          from: words.slice(f.start, f.end).map((w) => w.text),
          replacement: f.replacement,
          termId: f.termId,
          rule: f.rule,
          score: f.score,
        })),
      ),
    );
    return { terms: terms.length, fixes: r.fixes.length, buildMs: r.buildMs, matchMs: r.matchMs };
  };

  // Validate every saved decode first, so one bad meeting stops the run before anything is scored.
  const bad: string[] = [];
  for (const { meeting } of plan.on) {
    try {
      decode(meeting);
    } catch (e) {
      bad.push(`${meeting}: ${(e as Error).message}`);
    }
  }
  if (bad.length > 0) {
    console.error(
      `Batch D (re-decode with token probabilities) is required for:\n${bad.join('\n')}`,
    );
    process.exit(2);
  }
  if (padding.length > 0 && padding.length < 1000)
    throw new Error('E_PADDING_UNDER_1000: the padding control needs 1,000 or more terms');

  for (const { meeting } of plan.on) {
    const words = decode(meeting);
    writeWords(join(s2, 'pass', 'words', `${meeting}.json`), words);
    timing[meeting] = {
      words: words.length,
      ...run(meeting, 'on', words, asTerms(termsOf(meeting), 't')),
    };
    timing[`${meeting}+empty`] = run(meeting, 'empty', words, []);
    if (padding.length > 0)
      timing[`${meeting}+padonly`] = run(meeting, 'padonly', words, asTerms(padding, 'p'));
  }
  for (const job of plan.neg) {
    timing[`neg:${job.out}`] = run(
      job.out,
      'neg',
      decode(job.meeting),
      asTerms(termsOf(job.source), 'n'),
    );
  }
  writeFileSync(join(s2, 'pass', 'timing.json'), JSON.stringify(timing, null, 1));
  console.log(JSON.stringify(timing, null, 1));
}

// Compare as file URLs: on Windows argv[1] is a drive path, not a file:// URL.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
