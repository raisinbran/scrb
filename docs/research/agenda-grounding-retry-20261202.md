# Agenda grounding retry

**2026-12-02 | Public AMI only | Default 50/5 windows | Accuracy result pending.** No owner recordings or transcript text are included in this note.

## Method

- Reuses the four public AMI meetings checked in the 8a note: 28 manual decisions with word-pointer annotations.
- Runs Qwen3 14B Q4_K_M locally with the 8a scorer settings: tau 0.79 and the trigram scorer.
- Each classified fact is checked by the local model against its cited transcript lines. Missing or malformed checks fail closed and drop the affected items.
- Decision recall is reported under the original scorer and the evidence-line diagnostic. The latter checks whether a cited decision covers the public annotation's pointed lines.

## Results

The first `ES2002a` attempt was stopped by the author at 965 seconds before it finalized an output file. The owner then authorized a fresh same-configuration attempt; that run is in progress. No other meeting has been run.

| Measure                               |  Result |
| ------------------------------------- | ------: |
| Hallucination rate                    | pending |
| Decision recall, original scorer      | pending |
| Decision recall, evidence-line scorer | pending |
| Items dropped by grounding            | pending |

The acceptance bar is not yet established. No accuracy claim is made from the incomplete first attempt.

## Checks

- Grounding and AMI pointer mapping tests: 14 passed.
- `@scrb/outline` typecheck: passed.
- `npm run check`: typechecks and lint passed; tests reported 27 failures (2,815 passed, 116 skipped). The full-check failures and remaining unrun chained checks are recorded in the task handoff.
