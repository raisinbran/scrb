# Agenda grounding retry

**2026-12-02 | Public AMI only | Default 50/5 windows | Partial result; acceptance bar missed on ES2002a.** No owner recordings or transcript text are included in this note.

## Method

- Reuses the four public AMI meetings checked in the 8a note: 28 manual decisions with word-pointer annotations.
- Runs Qwen3 14B Q4_K_M locally with the 8a scorer settings: tau 0.79 and the trigram scorer.
- Each classified fact is checked by the local model against its cited transcript lines. Missing or malformed checks fail closed and drop the affected items.
- Decision recall is reported under the original scorer and the evidence-line diagnostic. The latter checks whether a cited decision covers the public annotation's pointed lines.

## Results

The first `ES2002a` attempt was stopped at 965 seconds before it finalized an output file. The owner then authorized the same-configuration retry to finish; it completed in 1,963.4 seconds. The remaining three meetings have not been run pending approval because ES2002a exceeded 20 minutes.

| Measure                               | ES2002a result |
| ------------------------------------- | -------------: |
| Hallucination rate (agenda-aware)     |   2/36 (5.56%) |
| Decision recall, original scorer      |            0/3 |
| Decision recall, evidence-line scorer |            1/3 |
| Items dropped by grounding            |              0 |

The ES2002a hallucination rate exceeds the 5% limit. Its evidence-line recall is 1/3 and original recall is 0/3. The 8a note's 6/6 evidence-line result came from invented seeds rather than this AMI meeting, so it is not a directly comparable baseline. The full four-meeting held-out set is incomplete, and aggregate acceptance is unverified. The strict-kind and kind-agnostic agenda-aware rows both report 2/36 hallucinations; the evidence-line decision diagnostic credited one of three references while the original scorer credited none. The model-citation-only agenda row also reports 2/36.

## Checks

- Grounding and AMI pointer mapping tests: 14 passed.
- `@scrb/outline` typecheck: passed.
- `npm run check`: typechecks and lint passed; tests reported 27 failures (2,815 passed, 116 skipped). The full-check failures and remaining unrun chained checks are recorded in the task handoff.
- ES2002a local model evaluation completed with exit code 0 in 1,963.4 seconds. The evaluation logs and JSON remain outside the repository; this report contains counts only.
