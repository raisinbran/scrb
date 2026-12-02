# 8a accuracy check: held-out invented pilot

**2026-12-01 | Base `8a518c5` | Invented data and public AMI annotations only | STOP.** Dev-only evaluation. No private recordings or private-meeting campaign were used.

## Prior evidence

- The N2 stage-1 audit manually read all 17 historical refused claims: **17/17 matched their cited evidence meaning**, but they were near-copies rather than paraphrases. Seeds 19–30 were used during tuning.
- Model-free scorer validation found the frozen `0.50/0.50` weight could not separate all 24 intended historical matches from 360 wrong role/line/amount pairs. A cosine-only candidate at `tau 0.71` credited 24/24 intended pairs and 0/360 wrong pairs, but it was selected on those same pairs. On the existing general-suite held-out set, it credited 8/10 paraphrases. Scorer defaults remain unchanged.
- Historical Qwen 14B results on reused seeds were original-scored decision recall 7/36 (19%), line-corrected recall 24/36 (67%), and hallucination 18/180 (10%). The correction checks evidence line, kind, verification and values; it does not establish claim meaning. The historical 7B run was 7/36 with 28% hallucination.

## Window comparison on seeds 31–32

These two new seeds were first evaluated as a 50/5 baseline, then used for a one-time 25/5 window comparison. They are configuration-selection evidence, not the final held-out result. Both runs used local **Qwen3 14B Q4_K_M**, `tau 0.79`, two-pass extraction and the offline trigram scorer.

| Window / overlap | Runtime | Pass-1 decision coverage | Kept decisions with OK verification | Original scorer | Evidence-line corrected | Hallucination | Valid citations |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 50 / 5 | 674.1 s | 6/6 | 6/6 | 2/6 | 6/6 | 5/50 (10.0%) | 50/50 |
| 25 / 5 | 994.6 s | 6/6 | 5/6 | 2/6 | 5/6 | 3/56 (5.4%) | 56/56 |

The smaller window did not increase pass-1 coverage on this pair and one decision was not kept after classification. The default remains **50/5**; the 25/5 setting stays an experimental option. No prompt change was made.

## Fresh held-out result

Seeds **33–34** were created after the comparison and were not used to choose the 25/5 setting. One fixed 25/5 run took **882 seconds**. Counts are pooled across 2 invented meetings and 6 gold decisions.

| Measure | Result |
| --- | ---: |
| Pass-1 decision coverage | 6/6 |
| Kept as decisions with OK verification | 6/6 |
| Original scorer decision recall | 2/6 (33%) |
| Evidence-line corrected decision recall | 6/6 (100%) |
| Valid citations | 54/54 |
| Hallucination | 6/54 (11.1%) |

The corrected diagnostic remains lenient: it credits evidence-line coverage, kind, verification and available values, not full claim meaning. The two-meeting sample is too small to establish general accuracy. The installed 7B model was unavailable; the local 9B model was not substituted. All three model runs were separately bounded below 20 minutes. Their invented-only outputs remain outside Git.

## AMI located decision references

Public AMI manual decision annotations and their word files are accessible. A count-only audit checked four meetings: **ES2002a (3 decisions / 36 word pointers), ES2002d (8 / 67), ES2006a (1 / 1), and ES2006c (16 / 249)**. All **28/28 decisions** had a pointer and all **353/353 pointer endpoints** resolved to annotated words. No transcript text is reproduced. The existing AMI comparison still uses abstract summaries as its reference, so its earlier 0/9 decision figure is not a valid accuracy measure.

## Gate decision: STOP

The fresh held-out 25/5 run numerically meets the 60% recall / under-15% hallucination stop rule (100% / 11.1%) under the evidence-line correction. **Do not treat this as a GO**: the sample contains only six decisions, the corrected score does not establish meaning, and 11.1% misses the 5% product hallucination bar. Historical original scoring also misses the 80% / 5% product bars. Pass-1 coverage was 6/6 on both the baseline and the fresh variant sample, so this work does not establish a recall gain. The accuracy gate remains **STOP**; no private campaign is authorized by these results.

## Checks and limits

- Focused two-pass tests: **12 passed**.
- `@scrb/outline` typecheck: passed.
- `npm run check:register`: passed.
- `npm run check`: stopped at desktop typecheck because `@vitejs/plugin-react` is absent from the linked dependency tree. Lint, the full test suite, and remaining checks were not reached.
- Generation quality remains unproven. No app, UI, or contract implementation is included.

## Owner decisions before 8b

1. If results remain below the 80% / 5% product bars, is a cited, user-accepted, clearly labelled draft acceptable?
2. Approve or reject the proposed contract design in the task brief.
3. Approve or reject a private held-out campaign on the owner's recordings, including duration and models.
4. Choose the local model to ship, considering size, speed, and hardware floor.

No decision above is made by this note.
