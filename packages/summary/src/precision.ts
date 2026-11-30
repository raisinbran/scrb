import type { ActionItem, DecisionItem, SummaryItem } from './types.js';

/**
 * Optional trims for the action and decision lists. Both are off unless asked for,
 * because each can drop an item the meeting really contained.
 */
export interface PrecisionOptions {
  /** Drop decisions that are only proposed or unresolved, and actions that are only proposed or unconfirmed. */
  settledOnly?: boolean;
  /** Drop items whose cited lines barely support them. */
  dropWeakEvidence?: boolean;
}

export const NO_PRECISION: PrecisionOptions = {};

/** Why this item is cut under `options`, or null to keep it. Impacts and open questions are never cut. */
export function precisionReason(item: SummaryItem, options: PrecisionOptions): string | null {
  if (item.kind !== 'action' && item.kind !== 'decision') return null;
  if (options.settledOnly && !isSettled(item)) return `not settled (${item.status})`;
  if (options.dropWeakEvidence && item.flags.includes('weak_evidence')) return 'weak evidence';
  return null;
}

function isSettled(item: ActionItem | DecisionItem): boolean {
  return item.kind === 'action'
    ? item.status === 'Agreed'
    : item.status === 'Decided' || item.status === 'Tentatively agreed';
}

/** Splits `items` into those kept and those cut, with the reason for each cut. */
export function applyPrecision<T extends SummaryItem>(
  items: T[],
  options: PrecisionOptions,
): { kept: T[]; cut: { item: T; reason: string }[] } {
  const kept: T[] = [];
  const cut: { item: T; reason: string }[] = [];
  for (const item of items) {
    const reason = precisionReason(item, options);
    if (reason) cut.push({ item, reason });
    else kept.push(item);
  }
  return { kept, cut };
}
