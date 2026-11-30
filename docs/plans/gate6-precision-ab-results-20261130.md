# Gate 6 precision: offline filter A/B results (2026-11-30)

Numbers only; no transcript or reference text. Offline refilter of the saved control run (c1) on the 8 fresh AMI meetings, per `docs/plans/gate6-precision-ab-runbook-20261130.md`. No model or GPU run. Scored with the unchanged raw scorer (content-token coverage >= 0.5) against the 100-item recall references. Run c2 is identical to c1 (514 items, 63/100).

## Result

| Arm | Items | Cut | Cut % | Raw recall | Reference items lost vs control |
| --- | ---: | ---: | ---: | ---: | --- |
| Control | 514 | 0 | 0% | 63/100 | none |
| settledOnly | 489 | 25 | 4.9% | 61/100 | ES2014d #7, TS3011c #7 |
| dropWeakEvidence | 508 | 6 | 1.2% | 63/100 | none |
| both | 483 | 31 | 6.0% | 61/100 | ES2014d #7, TS3011c #7 |

Indices are 0-based positions in each meeting's `recall-ref.json` items.

## Diagnosis (control, items / matched a reference)

- Actions: Agreed 160/40 (25%), Proposed 14/2 (14%), Unconfirmed 1/0; weak evidence 2/1; first pass 52/14, coverage pass 123/28.
- Decisions: Decided 111/46 (41%), Tentatively agreed 218/77 (35%), Proposed 10/0; weak evidence 4/1; first pass 115/43, coverage pass 224/80.
- Overall 514 items, 165 matched (32%).

The only clearly unproductive groups are Proposed decisions and Proposed or Unconfirmed actions (25 items, 2 matched), which is what settledOnly cuts. They are small.

## Reading

- No arm cuts more than 6% of items, so none comes close to the 514 to roughly 100 gap. Precision stays near 32% either way.
- dropWeakEvidence is free (no recall lost) but removes only 6 items.
- settledOnly cuts 25 items and loses 2 raw-matcher reference items (the plan's bar is at most 1). The hand-mapped recall for those two was not re-checked here; the runbook's hand re-check applies only to arms cutting more than 5%, which settledOnly (4.9%) and both (6.0%) straddle. If the owner wants these filters, the two lost items should be hand-checked first.
- Conclusion: no filter separates the extra items. As the runbook says for this case, the remaining lever is the larger-model comparison in the recall plan.

Per-meeting and hand-mapped precision were not produced in this pass.
