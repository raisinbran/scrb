import { contentStems } from './text.js';

/**
 * Deterministic clean-up of classified claims (dev-only). It removes line markers copied from the prompt,
 * leading discourse filler and speech-recognition stutter, then drops claims too short to stand alone.
 * It cannot tell a decision from an opinion or a recap; that stays with the prompt and the reviewer.
 */

const MARKER = /\[L\d+(?:\s*-\s*L?\d+)?\]/gi;
// Unambiguous spoken filler, removed only when the caller opts in (hygiene on). Words that can carry meaning at
// the start of a claim ("Right, left and center buttons ...") are never removed.
const FILLER = /^(?:(?:yeah|yep|yes|okay|ok|um|uh|erm|so)\b(?!-)[\s,]*)+/i;
const BOILERPLATE =
  /\b(?:end of the meeting|thank you|thanks (?:everyone|all)|see you (?:all )?(?:later|soon)|meeting is over)\b/i;

/** Always removes copied line markers; removes leading filler only with `filler: true` (optional, auditable). */
export function cleanClaim(text: string, opts: { filler?: boolean } = {}): string {
  let t = text.replace(MARKER, ' ').replace(/\s+/g, ' ').trim();
  if (opts.filler) t = t.replace(FILLER, '').trim();
  return t;
}

export interface Usable {
  ok: boolean;
  reason?: 'short' | 'few-content-words' | 'stutter' | 'boilerplate';
}

/** A claim must read as a standalone sentence: enough words, enough content words, no stutter, no sign-off. */
export function usableClaim(text: string): Usable {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length < 5) return { ok: false, reason: 'short' };
  if (words[0]!.toLowerCase() === words[1]!.toLowerCase()) return { ok: false, reason: 'stutter' };
  if (BOILERPLATE.test(text)) return { ok: false, reason: 'boilerplate' };
  if (new Set(contentStems(text)).size < 3) return { ok: false, reason: 'few-content-words' };
  return { ok: true };
}

/** Share of the claim's distinct content stems that also occur in the reference text. Lexical, not semantic. */
export function containment(claim: string, reference: string): number {
  const c = new Set(contentStems(claim));
  if (c.size === 0) return 0;
  const r = new Set(contentStems(reference));
  let hit = 0;
  for (const s of c) if (r.has(s)) hit += 1;
  return hit / c.size;
}
