# V-d Gate 6 settled-wording A/B: results (2026-11-30)

Numbers only. No transcript or reference text. Run on Regiurn (Windows, RTX 3080, llama.cpp b12854 CUDA 12.4, Qwen3.5-9B Q4_K_M), following [the runbook](v-d-ab-runbook-20261130.md). IS1004d, ES2015c and TS3005b, one process per meeting, one arm at a time, no concurrency.

## Outcome: success bar NOT met

Candidate wording (arm B) recovered **29/40**, against **28/40** for the current wording (arm A). The bar was 32/40, with IS1004d recovering at least two of its seven misses. IS1004d recovered none of them.

## Baseline was regenerated

The original baseline recordings (27/40) were lost, so the full pipeline was re-run live with the current wording and no narrative. The regenerated baseline scores **28/40**, one above the earlier 27, so the old run does not reproduce exactly. Arm A (seeded replay of the primary and next-steps answers, settled pass live) scored identically to the regenerated baseline, which confirms the seeding is sound.

## Recall (reference items recovered)

| Meeting | Regenerated baseline | Arm A (current) | Arm B (candidate) | Reference items |
| --- | --- | --- | --- | --- |
| IS1004d | 5 | 5 | 5 | 12 |
| ES2015c | 11 | 11 | 10 | 13 |
| TS3005b | 12 | 12 | 14 | 15 |
| **Total** | **28** | **28** | **29** | **40** |

B against A: IS1004d unchanged, ES2015c lost 1, TS3005b gained 2. Which individual numbered misses were recovered or lost is not recorded in the scorer output, so it is not reported here.

## Reference-matched precision and links

| Meeting | A | B |
| --- | --- | --- |
| IS1004d | 20/53 | 20/55 |
| ES2015c | 29/57 | 26/54 |
| TS3005b | 40/66 | 37/69 |

Links: every primary and secondary link points at a real line in both arms (A 198/198 and 21/21; B 200/200 and 18/18). Word-supported primary links: A 128/198, B 124/200. Reference-matched precision fell slightly in B on two of three meetings. The judge pass was not run.

## Requests, retries, time

Per meeting: 3, 3 and 4 primary requests; 6, 6 and 8 next-steps requests; 6, 6 and 8 settled requests. Arm runs live-only for the settled pass (6, 6 and 8 live requests) and replay the rest from the seed, with no retries or splits. Baseline took about 100 to 110 seconds of extraction per meeting. Arms took 32 to 55 seconds each. The whole exercise, including the model and server download, took well under the approved 2.5 hours.

## Conclusion

The settled-wording candidate does not move Gate 6 enough: +1 over the same-run control, with no gain on IS1004d. These three meetings are a fixed regression cohort; do not tune on them further. Gate 6 is not passed.

## Evidence (outside git)

`C:\Users\brand\scrb-gate6-baseline`: `fixtures/`, `baseline/` (recordings and extractions), `seed/`, `outA/`, `outB/`, `score-*.json`, logs. Tools in `C:\Users\brand\scrb-dev-assets`: `tools/llama-b12854-cuda12`, `models/llm/Qwen3.5-9B-Q4_K_M.gguf`. The AMI annotations were already present. The Python fixture builder wrote CRLF on Windows, which the parser silently read as an empty transcript (first attempt ran 0 sections, no model use); fixtures were converted to LF before the real runs.
