# Gate 6 recall: next approach (plan, 2026-11-30)

**Plan only. No run is authorized by this note.** Numbers and categories only; no transcript or reference text. Sources: [diagnosis](../research/v-d-diagnosis.md), [earlier attempts](../gates/gate-6-summary-recall.md), and the A/B results in PR #570 (`docs/research/v-d-ab-results-20261130.md`).

## Where recall stands

Same-run control 28/40 (70%); candidate settled wording 29/40; bar 32/40 (80%). IS1004d stayed at 5/12 in both arms. The earlier run scored 27/40 and could not be reproduced exactly (baseline lost, regenerated at 28), so run-to-run noise is already at least 1 item, and one item is 2.5 points.

## Why the prompt change failed

1. **The prompt was not the binding limit.** The diagnosis put 10 of 13 misses under "prompt wording", but that was a first hypothesis with no per-item trace. Rewording the settled read moved the total by +1 (ES2015c -1, TS3005b +2, IS1004d 0). That is evidence against wording as the main lever, not proof of capacity.
2. **IS1004d's misses are small design details and negative decisions in a meeting that revises itself.** Earlier work already showed a fourth "specifics" pass did not recover them (held-out 26/40 against 27/40). Two independent prompt attempts failing on the same items points at what the 9B model extracts from an 8,000-character window, or at the 50% word-overlap match, not at a missing instruction.
3. **The measure is too coarse to see small gains.** With 40 items, a +1 or +2 cannot be told from noise, and the three meetings have now been inspected and tuned on. Precision also fell slightly in the candidate arm on two of three meetings.

None of this is proved. What it supports is: stop spending runs on prompt wording against these three meetings.

## Options, ranked by expected gain per cost

| Rank | Option                                                                                                                                                                                                                                                                                                                          | Expected gain                                                                                                                                         | Cost and risk                                                                                                                                                                                                                          |
| ---: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
|    1 | **Measure first on a larger, fresh set, then restate or retarget.** Fill in the existing [hand-check pack](../gates/gate-6-hand-check-pack.md) (about 20 minutes, owner) so precision is known, and score recall on 8 or more AMI meetings never used for tuning, with a hand-judged reference rather than the short AMI lists. | Highest information. It tells us whether 68 to 70% is a real shortfall or a matcher artifact (two of the 13 misses were matcher artifacts, worth +2). | Needs fresh AMI fixtures prepared and about 5 minutes per meeting per arm. The owner may need to decide whether to restate the gate; that is a decision, not an engineering fix.                                                       |
|    2 | **Larger local model**, the one lever never tried. Compare it to the current model on the same fresh set, at most 3 meetings per process.                                                                                                                                                                                       | Plausibly the only change that adds extracted detail, since passes, merges, caps and wording all failed. Size of gain unknown.                        | Memory and speed on the owner's Mac and Windows hardware (the worker budgets about 8 GB for the model), model download, licence check, and a slower final summary. Needs owner approval for the model and for any run near 20 minutes. |
|    3 | **Smaller coverage windows** (for example 4,000 characters instead of 8,000), same prompts, as a single settings change.                                                                                                                                                                                                        | Small. Fewer lines per read could reduce omissions of minor details; the six-item cap per window then covers less text.                               | Doubles coverage requests, so about twice the extraction time. Untested; may raise duplicates and lower precision. Cheap to try once the fresh set exists.                                                                             |

Not recommended: more prompt variants, extra passes, merge or cap steps (all tried and removed), or any further tuning on IS1004d, ES2015c and TS3005b.

## Test that does not tune on the same three meetings

1. **Freeze the three meetings** as a regression cohort. They are only used to check that a change does not make them worse; no change is chosen because of them.
2. **Build a fresh set** of at least 8 AMI meetings not used so far (ES2012c was already prepared; TS3012b was left out for length and can be split by run). Prepare fixtures with the existing builder and write them with LF line endings: the Windows run showed CRLF is silently read as an empty transcript, so add a check that a fixture parses to a non-zero number of lines.
3. **Fix the bar before any run**: a change counts as an improvement only if it recovers at least 4 more items than the control on the fresh set, in a same-run paired comparison, without lowering precision by more than 5 points. Anything smaller is reported as no effect.
4. **Measure noise first**: run the control twice on the fresh set; if the two controls differ by 2 or more items, the bar is raised to match.
5. **One change per comparison, one run per arm.** Keep the seeded A/B tooling from #570 (only the pass under test runs live). Each process is one meeting; plan each batch under 20 minutes, and ask the owner before anything longer.
6. **Report numbers and category counts only**; keep scorer JSON, recordings and generated text outside git.

## Decisions needed from the owner

- Whether to fill in the hand-check pack (option 1) before any further model run.
- Whether a larger local model is acceptable on the target machines (option 2).
- Whether the Gate 6 recall target should be restated against a hand-judged set if option 1 shows the matcher understates recall.

## Order of work

Option 1 preparation (fixtures, noise check) in the cloud-safe parts first, then the owner's hand check, then option 2 or 3 on the fresh set at the pre-set bar. #570 stays unmerged; its tooling is needed for the paired runs.
