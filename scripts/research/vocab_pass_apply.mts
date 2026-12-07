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
//   pad/<meeting>.json     own terms plus the padding list (--padding: one term per line, none of them a true term)
//   timing.json            index build and match times per meeting
// No audio is read. Output holds transcript text from public AMI meetings only.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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
      current.ps.push(token.p ?? 0);
    }
    flush();
  }
  return words;
}

const out = (path: string, words: readonly { text: string; confidence?: number }[]) =>
  writeFileSync(
    path,
    JSON.stringify({
      transcription: words.map((w) => ({
        text: w.text,
        ...(w.confidence === undefined
          ? {}
          : { confidence: Math.round(w.confidence * 1000) / 1000 }),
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
  for (const d of ['words', 'on', 'neg', 'pad'])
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

  for (const { meeting } of plan.on) {
    const words = decode(meeting);
    out(join(s2, 'pass', 'words', `${meeting}.json`), words);
    const own = apply(words, asTerms(termsOf(meeting), 't'));
    out(join(s2, 'pass', 'on', `${meeting}.json`), own.result);
    timing[meeting] = {
      words: words.length,
      fixes: own.fixes.length,
      buildMs: own.buildMs,
      matchMs: own.matchMs,
    };
    if (padding.length > 0) {
      const padded = apply(words, [...asTerms(termsOf(meeting), 't'), ...asTerms(padding, 'p')]);
      out(join(s2, 'pass', 'pad', `${meeting}.json`), padded.result);
      timing[`${meeting}+padding`] = {
        terms: padding.length + termsOf(meeting).length,
        fixes: padded.fixes.length,
        buildMs: padded.buildMs,
        matchMs: padded.matchMs,
      };
    }
  }
  for (const job of plan.neg) {
    const foreign = apply(decode(job.meeting), asTerms(termsOf(job.source), 'n'));
    out(join(s2, 'pass', 'neg', `${job.out}.json`), foreign.result);
  }
  writeFileSync(join(s2, 'pass', 'timing.json'), JSON.stringify(timing, null, 1));
  console.log(JSON.stringify(timing, null, 1));
}

if (import.meta.url === `file://${process.argv[1]}`) main();
