import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  generateFacts,
  parseLines,
  ratio,
  scoreAgenda,
  verify,
  type AgendaMeeting,
  type AgendaScore,
  type GenFact,
} from './agenda.js';
import { loadAmiAgenda } from './agenda-ami.js';
import {
  assertOutsideGit,
  safeWriteFile,
  checkTextOptIn,
  decisionDiag,
  diagnose,
  generateTwoPass,
  textAllowedFor,
  type TwoPassResult,
} from './agenda-twopass.js';
import { synthMeeting } from './agenda-synth.js';
import { httpBackend, type Backend } from './backend.js';
import { norm } from './taskA.js';
import { agendaPromptHash, promptA, promptHash, SYSTEM } from './prompts.js';
import { parseJson, prepare } from './run.js';
import { reconcile, type ReconcileStats } from './reconcile.js';
import { trigramEmbedder, tuneTau, validateAll } from './validate.js';
import { parseOutline } from '../../src/parse.js';

/**
 * Dev-only comparison on invented meetings: the existing Task A prompt against the agenda-aware
 * extraction, same transcripts, same scorer. Usage (from packages/outline):

 * Add --synthetic-text (invented seeds only, with --out outside the repo) to also write claim, reference and
 * evidence text per decision to the --out file; never to stdout. Refused with AMI ids or an output path in a git checkout.
 *   npx tsx eval/model-test/agenda-compare.ts --url http://127.0.0.1:8089 --seeds 1,2,3 --out <dir outside repo>
 * Prints numbers only. Never run it on real recordings, agendas or notes.
 */

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

/** Task A text points, mapped onto agenda ids by title and filed as kind "info" (Task A has no kinds). */
async function taskAFacts(
  m: AgendaMeeting,
  backend: Backend,
): Promise<{ facts: GenFact[]; failed: number; chunks: number; reconciled: ReconcileStats }> {
  const items = parseOutline(m.agenda).items;
  const byTitle = new Map(items.map((i) => [norm(i.text), i.id]));
  const p = prepare(m);
  let facts: GenFact[] = [];
  const reconciled: ReconcileStats = { duplicates: 0, reversals: 0 };
  let failed = 0;
  for (const c of p.chunks) {
    const transcript = m.lines
      .slice(c.from, c.to + 1)
      .map((l, k) => `[L${c.from + k + 1}] ${l.speaker}: ${l.text}`)
      .join('\n');
    try {
      const out = parseJson(
        await backend.complete({ system: SYSTEM, user: promptA(m.outline, transcript) }),
      ) as { topics?: { title?: unknown; points?: { text?: unknown; cite?: unknown }[] }[] };
      if (!Array.isArray(out.topics)) throw new Error('shape');
      const incoming: GenFact[] = [];
      for (const t of out.topics) {
        const title = typeof t.title === 'string' ? t.title : '';
        const id = byTitle.get(norm(title));
        for (const pt of t.points ?? []) {
          if (typeof pt.text !== 'string' || !pt.text) continue;
          let cite = parseLines(pt.cite, m.lines.length);
          if (cite && (cite.from < c.from + 1 || cite.to > c.to + 1)) cite = null;
          incoming.push({
            topic: id ?? 'new',
            ...(id ? {} : { newTopic: title || 'Untitled' }),
            kind: 'info',
            text: pt.text,
            cite,
          });
        }
      }
      facts = reconcile(facts, incoming, reconciled);
    } catch {
      failed += 1;
    }
  }
  return { facts, failed, chunks: p.chunks.length, reconciled };
}

function sample(): { serverMiB: number | null; gpuMiB: number | null } {
  let serverMiB: number | null = null;
  let gpuMiB: number | null = null;
  try {
    const t = execFileSync(
      'tasklist',
      ['/FI', 'IMAGENAME eq llama-server.exe', '/FO', 'CSV', '/NH'],
      {
        encoding: 'utf8',
      },
    );
    const kb = /"([\d,]+) K"\s*$/m.exec(t.trim());
    if (kb) serverMiB = Math.round(Number(kb[1]!.replace(/,/g, '')) / 1024);
  } catch {
    /* unavailable */
  }
  try {
    const t = execFileSync(
      'nvidia-smi',
      ['--query-gpu=memory.used', '--format=csv,noheader,nounits'],
      { encoding: 'utf8' },
    );
    gpuMiB = Number(t.trim().split(/\s+/)[0]);
  } catch {
    /* unavailable */
  }
  return { serverMiB, gpuMiB };
}

const pct = (r: { num: number; den: number }): string => (r.den > 0 ? `${r.num}/${r.den}` : 'n/a');

function line(name: string, s: AgendaScore, extra: object): object {
  return {
    name,
    decisionRecall: pct(s.decisionRecall),
    dateRecall: pct(s.dateRecall),
    hallucination: pct(s.hallucination),
    hallucinationRate: ratio(s.hallucination),
    validCitations: pct(s.validCitations),
    editDistance: s.editDistance,
    wordEdit: s.wordEdit,
    review: s.review,
    ...extra,
  };
}

/**
 * Safe bucket for a model-provided citation: never the content, because a malformed citation can hold
 * copied speech. Well-formed line references keep their shape with digits masked.
 */
export function citeShape(c: unknown): string {
  if (typeof c === 'string') {
    const masked = c.replace(/\d+/g, 'N');
    return /^L?N(?:-L?N)?$/.test(masked) ? `"${masked}"` : 'string-other';
  }
  if (c === undefined) return 'missing';
  if (c === null) return 'null';
  return Array.isArray(c) ? 'array' : typeof c;
}

/** Stdout dump row. Text and cited span are included only for invented meetings; real or public ones carry counts only. */
export function dumpEntry(
  seed: string,
  cause: unknown,
  f: GenFact,
  lines: readonly { text: string }[],
): object {
  const text = seed.startsWith('synth-');
  return {
    seed,
    cause,
    kind: f.kind,
    topic: f.topic,
    text: text ? f.text : null,
    cite: f.cite,
    span:
      text && f.cite
        ? lines
            .slice(f.cite.from - 1, f.cite.to)
            .map((l) => l.text)
            .join(' | ')
        : null,
  };
}

async function main(): Promise<void> {
  const url = arg('url') ?? 'http://127.0.0.1:8089';
  const seeds = (arg('seeds') ?? '1,2,3').split(',').map(Number);
  const out = arg('out');
  const mode = arg('mode') ?? 'single';
  const maxTokens = arg('max-tokens') ? Number(arg('max-tokens')) : undefined;
  const inner = httpBackend(url, arg('model-label') ?? 'qwen2.5-7b-instruct-q4_k_m', {
    ...(maxTokens ? { maxTokens } : {}),
    // A thinking model (Qwen3.5) otherwise spends its whole reply budget reasoning (incident A-1530).
    ...(process.argv.includes('--no-think')
      ? { extraBody: { chat_template_kwargs: { enable_thinking: false } } }
      : {}),
  });
  const raws: { agenda: boolean; text: string; total: number }[] = [];
  let totalLines = 0;
  const backend: Backend = {
    id: inner.id,
    async complete(req) {
      const text = await inner.complete(req);
      raws.push({ agenda: req.user.startsWith('Agenda topics'), text, total: totalLines });
      return text;
    },
  };
  const embedderId = arg('embedder') ?? 'trigram';
  const embed =
    embedderId === 'minilm'
      ? await (await import('../embedder.js')).loadEmbedder()
      : trigramEmbedder();
  let tau = Number(arg('tau') ?? 0.6);
  let validation: unknown = null;
  if (arg('validate')) {
    tau = await tuneTau(embed);
    const v = await validateAll(embed, tau);
    validation = { tau, ...v };
  }
  const opt = { tau };
  const amiDir = arg('ami');
  const amiIds = (arg('ami-ids') ?? '').split(',').filter(Boolean);
  const textFlag = process.argv.includes('--synthetic-text');
  if (textFlag) checkTextOptIn({ amiIds, out });
  // Any result file can carry claim text (two-pass texts, invented-meeting dumps), so validate the destination before any write.
  if (out) assertOutsideGit(out);
  const peak = { serverMiB: 0, gpuMiB: 0 };
  const timer = setInterval(() => {
    const s = sample();
    peak.serverMiB = Math.max(peak.serverMiB, s.serverMiB ?? 0);
    peak.gpuMiB = Math.max(peak.gpuMiB, s.gpuMiB ?? 0);
  }, 5000);
  const rows: object[] = [];
  const dump: object[] = [];
  /**
   * Kept facts with text, for independent review. Written to --out only, and only when --out is outside a
   * git checkout; stdout drops every `texts` key. The older `dump` array prints to stdout but carries text only
   * for invented meetings (see dumpEntry).
   */
  const texts: object[] = [];
  const t0 = Date.now();
  const todo: { label: string; m: AgendaMeeting }[] = [
    ...(arg('seeds') === 'none' ? [] : seeds).map((seed) => ({
      label: `synth-${seed}`,
      m: synthMeeting(seed),
    })),
    ...amiIds.map((id) => ({ label: `ami-${id}`, m: loadAmiAgenda(amiDir!, id)! })),
  ];
  for (const { label: seed, m } of todo) {
    totalLines = m.lines.length;
    const items = parseOutline(m.agenda).items;
    const words = m.lines.reduce((n, l) => n + l.text.split(/\s+/).length, 0);
    let t = Date.now();
    const a =
      mode === 'twopass'
        ? {
            facts: [] as GenFact[],
            failed: 0,
            chunks: 0,
            reconciled: { duplicates: 0, reversals: 0 },
          }
        : await taskAFacts(m, backend);
    const secA = (Date.now() - t) / 1000;
    t = Date.now();
    const g =
      mode === 'twopass'
        ? await generateTwoPass(m, backend, { hygiene: process.argv.includes('--hygiene') })
        : await generateFacts(m, backend);
    const tp = mode === 'twopass' ? (g as TwoPassResult) : null;
    const hasEvidence = m.facts.some((fact) => fact.line || fact.evidenceLines?.length);
    const diag = tp && hasEvidence ? diagnose(m, tp) : null;
    const secG = (Date.now() - t) / 1000;
    const aVerdicts = a.facts.map((f) => verify(f, items, m.lines));
    const meta = { seed, lines: m.lines.length, words, refFacts: m.facts.length };
    const aStrict = await scoreAgenda(m, a.facts, aVerdicts, embed, opt);
    const aLoose = await scoreAgenda(m, a.facts, aVerdicts, embed, { ...opt, kindStrict: false });
    const gStrict = await scoreAgenda(m, g.facts, g.verdicts, embed, opt);
    const gLoose = await scoreAgenda(m, g.facts, g.verdicts, embed, { ...opt, kindStrict: false });
    const decDiag =
      tp && hasEvidence
        ? await decisionDiag(m, tp, g.verdicts, gStrict.pair, embed, tau, {
            withText: textAllowedFor(textFlag, seed),
          })
        : null;
    g.facts.forEach((f, i) => {
      if (g.why[i] === 'ok') return;
      dump.push(dumpEntry(seed, g.why[i], f, m.lines));
    });
    g.facts.forEach((f, i) => {
      if (tp && f.cite)
        texts.push({
          seed,
          kind: f.kind,
          verdict: g.verdicts[i],
          cite: f.cite,
          claim: f.text,
          evidence: m.lines.slice(f.cite.from - 1, f.cite.to).map((l) => l.text),
        });
    });
    const modelOnly = g.verdicts.map((v, i) => (g.facts[i]!.resolved ? ('badCite' as const) : v));
    const gModel = await scoreAgenda(m, g.facts, modelOnly, embed, opt);
    const kinds: Record<string, number> = {};
    for (const f of g.facts) kinds[f.kind] = (kinds[f.kind] ?? 0) + 1;
    const verdictCounts: Record<string, number> = {};
    for (const v of g.verdicts) verdictCounts[v] = (verdictCounts[v] ?? 0) + 1;
    rows.push(
      line('taskA-prompt (kind-agnostic credit)', aLoose, {
        ...meta,
        facts: a.facts.length,
        failedChunks: a.failed,
        chunks: a.chunks,
        reconciled: a.reconciled,
        wallSeconds: secA,
      }),
      line('taskA-prompt (strict kinds)', aStrict, { ...meta }),
      line('agenda-aware (model citations only)', gModel, { ...meta }),
      line('agenda-aware (kind-agnostic credit)', gLoose, {
        ...meta,
        kinds,
        verdictCounts,
        causes: g.causes,
        resolvedCites: g.resolvedCites,
        diag,
        decDiag,
        nCandidates: tp?.candidates.length,
        dropped: tp?.dropped,
        groundingDropped: tp?.groundingDropped,
        hygieneDropped: tp?.hygieneDropped,
        hygieneRewritten: tp?.hygieneRewritten,
        other: tp?.other,
        unanswered: tp?.unanswered,
        errors: tp?.errors.length,
      }),
      line('agenda-aware (strict kinds)', gStrict, {
        ...meta,
        facts: g.facts.length,
        failedChunks: g.failedChunks,
        chunks: g.chunks,
        reconciled: g.reconciled,
        wallSeconds: secG,
      }),
    );
    if (out) {
      safeWriteFile(out, JSON.stringify({ partial: true, rows }, null, 2));
    }
  }
  clearInterval(timer);
  const citeStats: Record<string, Record<string, { count: number; parsed: number }>> = {
    agenda: {},
    taskA: {},
  };
  const rejected: string[] = [];
  for (const r of raws) {
    let facts: { cite?: unknown }[];
    try {
      const j = parseJson(r.text) as {
        facts?: { cite?: unknown }[];
        topics?: { points?: { cite?: unknown }[] }[];
      };
      facts = j.facts ?? (j.topics ?? []).flatMap((t) => t.points ?? []);
    } catch {
      continue;
    }
    for (const f of facts) {
      const c = f.cite;
      const shape = citeShape(c);
      const bucket = (citeStats[r.agenda ? 'agenda' : 'taskA'] ??= {});
      const e = (bucket[shape] ??= { count: 0, parsed: 0 });
      e.count += 1;
      if (parseLines(c, r.total)) e.parsed += 1;
      else if (rejected.length < 40)
        rejected.push(`${r.agenda ? 'agenda' : 'taskA'} ${shape} of ${r.total}`);
    }
  }
  const result = {
    promptHash: promptHash(),
    agendaPromptHash: agendaPromptHash(),
    embedder: embedderId,
    tau,
    validation,
    totalWallSeconds: (Date.now() - t0) / 1000,
    peakServerWorkingSetMiB: peak.serverMiB || null,
    peakGpuUsedMiB: peak.gpuMiB || null,
    citeStats,
    rejected,
    dump,
    texts: out ? texts : [],
    rows,
  };
  // Claim and evidence text goes to the --out file only, never to stdout, and only outside a git checkout.
  if (texts.length > 0 && out) assertOutsideGit(out);
  console.log(JSON.stringify(result, (k, v: unknown) => (k === 'texts' ? undefined : v), 2));
  if (out) {
    safeWriteFile(out, JSON.stringify(result, null, 2));
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e: unknown) => {
    console.log('FAILED', e instanceof Error ? e.message : 'unknown');
    process.exitCode = 1;
  });
}
