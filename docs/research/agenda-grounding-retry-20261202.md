# Agenda grounding retry

**2026-12-02 | Public AMI only | Default 50/5 windows | Accuracy bar missed.** No owner recordings or transcript text are included in this note.

## Method

- Reuses the four public AMI meetings checked in the 8a note: 28 manual decisions with word-pointer annotations.
- Runs Qwen3 14B Q4_K_M locally with the 8a scorer settings: tau 0.79 and the trigram scorer.
- Each classified fact is checked by the local model against its cited transcript lines. Missing or malformed checks fail closed and drop the affected items.
- Decision recall is reported under the original scorer and the evidence-line diagnostic. The latter checks whether a cited decision covers the public annotation's pointed lines.

## Results

The first `ES2002a` attempt was stopped at 965 seconds before it finalized an output file. The owner then authorized the same-configuration retry to finish; it completed in 1,963.4 seconds. After review of that duration, the owner approved the remaining three runs. `ES2006a` completed in 2,147.9 seconds, `ES2002d` in 27,570.8 seconds, and `ES2006c` in 4,978.7 seconds.

| Meeting |  Hallucinations | Original decision recall | Evidence-line decision recall | Grounding drops |
| ------- | --------------: | -----------------------: | ----------------------------: | --------------: |
| ES2002a |    2/36 (5.56%) |                      0/3 |                           1/3 |               0 |
| ES2006a |       0/25 (0%) |                      0/1 |                           0/1 |               0 |
| ES2002d | 31/177 (17.51%) |                      0/8 |                           3/8 |               2 |
| ES2006c |    2/77 (2.60%) |                     0/16 |                          6/16 |               1 |
| Total   | 35/315 (11.11%) |                     0/28 |                         10/28 |               3 |

The final hallucination rate exceeds the 5% limit. The evidence-line diagnostic credited ten of twenty-eight references, while the original scorer credited none. The 8a note's 6/6 evidence-line result came from invented seeds rather than this AMI set, so it is not a directly comparable baseline; the evidence-line decision result therefore cannot establish non-inferiority to that baseline. Strict-kind and kind-agnostic agenda-aware rows had the same hallucination counts for all four meetings.

## Checks

- Grounding and AMI pointer mapping tests: 14 passed.
- `@scrb/outline` typecheck: passed.
- `npm run check`: typechecks and lint passed; tests reported 27 failures across 9 files (2,815 passed, 116 skipped). The Windows environment failures are described in incident A-1339.
- `npm run check:boundaries`, `npm run check:gate-status`, and `npm run check:register`: passed when run directly.
- The four local model evaluations completed successfully in 1,963.4, 2,147.9, 27,570.8, and 4,978.7 seconds. Evaluation JSON and logs remain outside the repository; this report contains aggregate counts only.
