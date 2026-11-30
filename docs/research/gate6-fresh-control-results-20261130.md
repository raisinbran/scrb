# Gate 6 fresh-set control recall: results (2026-11-30)

Numbers only; no transcript or reference text. Step 2 of the [recall plan](../plans/gate6-recall-next-approach-20261130.md), on the [fresh reference](gate6-fresh-recall-reference-20261130.md) after five owner-approved fixes (100 items; 62 firm). Draft reference, one reader's judgement, not owner-checked.

**Approval:** the owner approved this Gate 6 step 2 measurement on Regiurn on 2026-11-30 at 03:06 UTC (control run plus noise check, estimated 3 to 4 hours). Each run was planned well under that; both runs took about 26 minutes in total.

## Setup

Current pipeline, unchanged: Qwen3.5-9B Q4_K_M, CUDA llama-server b12854, default settled wording, coverage 8,000 characters, no narrative. Built `dist` from the PR #570 tooling. Each meeting in its own process into an empty output folder, so no saved answers were reused (cache off). Scored with the gate scorer's rule (an output action or decision contains at least 50% of the reference item's stemmed content words), pooled actions and decisions. Outputs stay outside git.

## Recall

| Meeting   | Series |        Recovered | Firm items recovered | Output items |
| --------- | ------ | ---------------: | -------------------: | -----------: |
| ES2013d   | final  |             8/12 |                  7/9 |           73 |
| ES2014d   | final  |             8/10 |                  6/7 |           68 |
| IS1003d   | final  |             6/11 |                  3/5 |           74 |
| IS1007d   | final  |             4/10 |                  1/3 |           64 |
| ES2006c   | middle |             9/16 |                 7/11 |           54 |
| ES2009c   | middle |             8/14 |                  5/8 |           56 |
| TS3007c   | middle |            10/12 |                 8/10 |           60 |
| TS3011c   | middle |            10/15 |                  7/9 |           65 |
| **Total** |        | **63/100 (63%)** |      **44/62 (71%)** |          514 |

Final-design meetings: 26/43 (60%). Middle meetings: 37/57 (65%). Against the 80% bar (80 items) the control is 17 items short.

## Noise

The second identical run produced byte-identical output text for all 8 meetings: 0 items gained, 0 lost, same item counts. With the cache off, repeat runs on this build and this machine were identical across two runs, so one control run looks sufficient here (not shown for other builds or hardware), and the plan's third run was not needed (about 26 minutes for both runs, not hours).

## What it says

- **Scorer vs model.** Run-to-run noise was zero in these two runs, which suggests (not proves) that the earlier 27 versus 28 shift on the held-out three was a build or hardware difference, not sampling. A difference between arms on this fixed set and machine is then not sampling noise, but still comes from a 100-item set where one item is 1 point, and from a matcher that cannot see paraphrases. The 37 misses are not split into model misses and matcher artifacts yet; that needs a hand check of the unmatched items and is the next cheap step.
- Recall sits near the held-out 68%, below the 80% bar, with the lowest meetings (IS1007d, IS1003d) being the heavy-overlap ones whose reference timestamps and wording are the least reliable.
- Output has 54 to 74 items per meeting for 10 to 16 reference items, so precision stays the larger open problem.
- The plan's improvement bar (4 points over control) is about 4 items on this set; with deterministic runs, a paired comparison needs only one run per arm.
