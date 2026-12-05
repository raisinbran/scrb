import type { AgendaMeeting, FactKind, GenFact } from './agenda.js';
import { contentStems, f1 } from './text.js';

/**
 * Model-free note finder (dev-only). Every candidate is a verbatim sentence from one transcript line, so
 * its evidence is real by construction; whether it is a real decision or action is what gets measured.
 * Hedged, questioning and negated-decision sentences are never labelled as decisions. Changes of mind
 * (a later decision replacing an earlier one) are not handled yet.
 */

const MONTHS =
  'January|February|March|April|May|June|July|August|September|October|November|December';

const HEDGE =
  /\b(should we|shall we|what if|maybe|perhaps|might|could we|can we|do we|did we|have we|if we|not sure|wondering|i suggest|we could|i propose|thinking about|considering|haven'?t (yet )?(decided|agreed|chosen|selected)|have not (yet )?(decided|agreed|chosen|selected)|not (yet )?(decided|agreed)|didn'?t (decide|agree)|did not (decide|agree)|undecided|no decision)\b/i;
const DECISION =
  /\b(we|they|the team|everyone|management)\s+(have\s+|had\s+|all\s+)?(decided|agreed|selected|chose|approved|settled on|resolved)\b|\b(let'?s|we'?ll|we will|we are going to|we'?re going to) go with\b|\bthe decision is\b|\bit'?s (been )?(decided|settled)\b/i;
const ACTION_VERBS =
  'send|confirm|share|review|prepare|follow up|check|update|draft|book|schedule|write|file|submit|call|email|finish|deliver|fix|set up|organi[sz]e|circulate';
const ACTION = new RegExp(
  `\\b(I|[A-Z][a-z]+)\\s+(will|'ll|is going to|are going to)\\s+(${ACTION_VERBS})\\b|\\bI'll\\s+(${ACTION_VERBS})\\b`,
);
const DATE = new RegExp(`\\b(${MONTHS})\\s+\\d{1,2}(st|nd|rd|th)?\\b`);
const CAVEAT =
  /\b(might not|may not|is a risk|a risk|could be a problem|worried|concern is|might be slow)\b/i;

/** Open questions about who/when/which, not conversational ones such as "does anyone have questions". */
const QUESTION = /^(who|when|which|where|how|what)\b.*\b(will|should|do we|are we|is the)\b/i;

const sentences = (t: string): string[] =>
  t
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

export interface RulesOptions {
  /** Agenda text ("1. Budget" per line). Candidates are filed under the best-matching item (o1...). */
  agenda?: string;
}

/** Items from agenda text, numbering stripped; ids o1, o2 ... in order. */
export function agendaItems(agenda: string): { id: string; title: string }[] {
  return agenda
    .split('\n')
    .map((l) => l.replace(/^\s*(\d+[.)]|[-*•])\s*/, '').trim())
    .filter(Boolean)
    .map((title, i) => ({ id: `o${i + 1}`, title }));
}

export function classifySentence(s: string): FactKind | null {
  const hedged = HEDGE.test(s);
  if (/\?\s*$/.test(s) && QUESTION.test(s)) return 'question';
  if (!hedged && DECISION.test(s)) return 'decision';
  if (!hedged && ACTION.test(s)) return 'action';
  if (!hedged && DATE.test(s)) return 'date';
  if (CAVEAT.test(s)) return 'caveat';
  return null;
}

export function findCandidates(
  lines: readonly { speaker: string; text: string }[],
  opts: RulesOptions = {},
): GenFact[] {
  const items = opts.agenda ? agendaItems(opts.agenda) : [];
  const out: GenFact[] = [];
  lines.forEach((line, i) => {
    for (const s of sentences(line.text)) {
      const kind = classifySentence(s);
      if (!kind) continue;
      const g: GenFact = { topic: '', kind, text: s, cite: { from: i + 1, to: i + 1 } };
      const m = ACTION.exec(s);
      if (kind === 'action' && m) g.owner = m[1] === 'I' || !m[1] ? line.speaker : m[1];
      if (items.length > 0) {
        const near = lines
          .slice(Math.max(0, i - 3), i + 1)
          .map((l) => l.text)
          .join(' ');
        let best = { id: '', sc: 0 };
        for (const it of items) {
          const sc = f1(contentStems(near), contentStems(it.title));
          if (sc > best.sc) best = { id: it.id, sc };
        }
        g.topic = best.id;
      }
      out.push(g);
    }
  });
  return out;
}

export interface RulesScore {
  gold: Record<string, number>;
  found: Record<string, number>;
  /** Candidates that matched no reference fact (line, kind, value). Not all are errors: references are not exhaustive. */
  unmatched: Record<string, number>;
  candidates: number;
}

const bump = (r: Record<string, number>, k: string): void => {
  r[k] = (r[k] ?? 0) + 1;
};

/**
 * Line-based check on a fixture with known evidence lines: a reference fact counts as found when one
 * not-yet-used candidate of its kind sits on its line and holds its value. This is not semantic recall.
 */
export function scoreRules(m: AgendaMeeting, found: readonly GenFact[]): RulesScore {
  const s: RulesScore = { gold: {}, found: {}, unmatched: {}, candidates: found.length };
  const used = new Set<number>();
  for (const g of m.facts) {
    if (!g.line) continue;
    bump(s.gold, g.kind);
    const k = found.findIndex(
      (c, i) =>
        !used.has(i) &&
        c.kind === g.kind &&
        !!c.cite &&
        c.cite.from <= g.line! &&
        g.line! <= c.cite.to &&
        (!g.value || c.text.includes(g.value)),
    );
    if (k >= 0) {
      used.add(k);
      bump(s.found, g.kind);
    }
  }
  found.forEach((c, i) => {
    if (!used.has(i)) bump(s.unmatched, c.kind);
  });
  return s;
}
