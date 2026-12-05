# Gate 6 precision: diagnosis and paired A/B runbook (2026-11-30)

Numbers only; no transcript, reference or output text goes in this file or in any PR. **This note authorizes no model run.** Nothing here needs the GPU: every step reads the saved control outputs on Regiurn and takes seconds.

## Problem

On the 8 fresh AMI meetings the control run produced 514 actions and decisions (54 to 74 per meeting) against 100 reference items (10 to 16 per meeting). Recall is provisionally about 84 to 86% by hand check, so the goal is fewer items without losing recall. Earlier work (see [recall notes](../gates/gate-6-summary-recall.md)) already ruled out a looser merge, a "later overrides earlier" step and an items-per-minute cap, so this change does not repeat them.

## What the pipeline can produce that is not settled

I could not see the saved outputs from the cloud, so the split of the 514 into causes is **not measured yet**; this is what the code allows. The first pass lists "every" action and decision and may mark them proposed, unresolved or unconfirmed (`prompts.ts`, `schema.ts`). The two coverage passes can only return agreed actions and decided or tentatively agreed decisions (`ACTIONS_ONLY_SCHEMA`, `DECISIONS_ONLY_SCHEMA`), so a coverage item is never unsettled by its own status. It can still be cut: when dedupe merges a coverage item into a first-pass item, the first-pass item can win, and a decision takes the first pass's status; an action keeps its own. A settled coverage item merged into an unsettled first-pass item is then cut by `settledOnly`, which can lose recall coverage was meant to restore. The `diagnose` groups "status X and raised more than once" count these. First-pass items that carry an unsettled status, items whose cited lines barely support them (`weak_evidence`), and paraphrases of the same point from different passes are the candidates.

## The change (off by default)

`packages/summary/src/precision.ts`, option `precision` on `extractItems`, applied after dedupe. Cut items are listed in `rejected` with the reason, never silently lost.

- `settledOnly`: cut decisions that are Proposed or Unresolved, and actions that are Proposed or Unconfirmed.
- `dropWeakEvidence`: cut actions and decisions flagged `weak_evidence`.

Impacts and open questions are never cut. A looser duplicate merge is not built: its past form merged different tasks, and a repeat cannot be told from a related task by wording alone.

## Steps on Regiurn (all offline, on the saved control outputs)

Use the fresh-set fixtures and the control output folder from the control run (`C:\Users\brand\scrb-gate6-fresh`, paths as there). Build once: `npm ci --ignore-scripts` then `npm run build -w @scrb/summary`. Do not use ES2015c, IS1004d or TS3005b.

1. **Diagnose** the control outputs: `node dist/eval/diagnose.js <fixtures> <control_out> <8 meetings>`. It prints, per group, items and how many match a reference (counts only). The groups are first pass or coverage pass, status, raised once or more, weak evidence, no owner, and lookalike of an earlier item. A group whose matched share is far below the overall share is cheap to cut; a group near or above it is not.
2. **Refilter** into separate folders, one flag set each: `node dist/eval/refilter.js <control_out> <arm_out> <8 meetings> [--settled-only] [--drop-weak]`. Arms: settled-only, drop-weak, both.
3. **Score each arm and the control** with the unchanged scorer: `node dist/eval/gate6.js <fixtures> <dir> <8 meetings> --json <scores_outside_git>`.
4. **Compare as the plan's bar says**: a change counts only if recall on the 100-item set (hand-judged mapping, same labels as the control) drops by at most 1 item and the item count falls clearly. Report items kept, items cut, recall under the matcher and under the agreed hand mapping, and reference-matched precision, per meeting and pooled. The matcher understates recall, so for any arm that cuts more than 5% of items, re-check the cut items that matched a reference by hand.
5. A live run with `run.js --settled-only` is not needed: the filter runs after dedupe on already-deduped items, so refiltering a saved extraction gives the same items. Refilter also records cuts in `rejected`, re-flags conflicts on the remaining decisions and renumbers ids; order among equal timestamps may differ, which the scorer ignores. Only run it if the owner wants a live confirmation.

## What the result decides

If a group is both large and rarely matched, ship that filter as the default for summaries only after an independent review of the recall check; the UI then shows fewer unsettled items, a product change the owner decides. If no group separates, report no effect and stop: the remaining lever is the larger-model comparison already in the recall plan.

Risk to say plainly: unsettled decisions and proposed actions are real content some readers want. Earlier work found status a weak signal (18 to 46% matched), so the likely outcome is a modest cut at a small recall cost, not a fix.
