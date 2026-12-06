# Agenda notes: Qwen3.5-4B on four AMI meetings, with claim hygiene

Second run of the same pipeline on the four fixed public AMI meetings (28 annotated decisions), same model, server flags, window 50/5 and trigram scorer (tau 0.6) as the first run, with the clean-up from this change: copied line markers always stripped, a stricter claim prompt, and (`--hygiene`) claims dropped when they are shorter than five words, start with a stutter, are a sign-off or have fewer than three content words. Numbers only; claim text stays in files outside git.

## Numbers (first run in brackets)

| Meeting | Facts kept | Unsupported by scorer (strict) | Span coverage | Contained in reference (new) | Original-scorer recall | Hygiene drops |
| ------- | ---------: | -----------------------------: | ------------: | ---------------------------: | ---------------------: | ------------: |
| ES2006a |    10 (13) |                          0 (1) |     0/1 (0/1) |                            0 |                    0/1 |             0 |
| ES2002a |     6 (17) |                          1 (6) |     0/3 (0/3) |                            0 |                    0/3 |             2 |
| ES2006c |     9 (24) |                          0 (3) |   3/16 (5/16) |                            2 |                   0/16 |             2 |
| ES2002d |    29 (77) |                         7 (12) |     2/8 (5/8) |                            0 |                    0/8 |            11 |
| Total   |   54 (131) |          8 (22), 14.8% (16.8%) |  5/28 (10/28) |                            2 |                   0/28 |            15 |

The kind-agnostic row counts 10 of 54 unsupported (18.5%). The grounding model check dropped 2 facts (ES2002d), none elsewhere. Peak video memory 3,572 MiB; run time 40, 46, 90 and 173 seconds. Two calls failed (both in ES2006c).

`spanContained` is span coverage plus at least 70% of the claim's content words found in the annotated reference text, a lexical view that does not penalise a short correct claim for a long reference. It is not semantic recall either.

## What changed and what it means

The kept facts fell by 59% (131 to 54), but only 15 of the 77 removed were dropped by the hygiene filter and 2 by the grounding check; the rest came from the stricter prompt or the model's own answers (the "other" counts were not reported, so this is not broken down). The unsupported share barely moved (16.8% to 14.8%) and span coverage went from 10 to 5 of 28. These two coverage counts are not strictly comparable: the first run used the first-overlapping-claim rule and the second the later, ranked rule, and both are greedy in gold order. A lower kept-claim count alone does not show that correct claims were removed. The counts should be recomputed from the retained outputs with the same diagnostic before any conclusion is drawn; no inference rerun is needed for that. Whether the kept set is more useful was not judged: that needs an independent meaning-level read like the one done for the first run. Decision recall stays 0 of 28 by the original scorer and the product bars (under 5% invented, 80% recall) are still far away.

## What the two runs say about the approach

- Where decisions go missing is not separated here: even in the first run, 18 of 28 annotated decisions had no kept decision citing their discussion. That counts kept decisions, not pass-1 candidates, so it cannot say whether pass 1 missed them or later stages dropped them (the saved candidate counts were not reported in this note). Later runs on a 9B model (PR 680 note) suggest pass 1 is the main loss, but model and design changed together there too, so the separate contribution of each is not established.
- The AMI decision annotation links a whole multi-speaker discussion, not one sentence, so a sentence-level claim can only ever match part of it. A discussion-level measure with a meaning judge is the fair comparison.
- No run so far shows what a strong model can do on this text, so we cannot tell whether the gap is the model, the pipeline or the bar.

## Proposed next experiment

An upper-bound check on the same four public meetings: a strong model reads each meeting in a few large chunks and lists the decisions it finds, one short claim plus cited lines each; an independent judge then matches claims to the 28 annotated decisions by meaning and rates every unmatched claim as real, partial or invented. If a strong model reaches the bars, the local model is the gap and its size is the lever; if it does not, the bar or the extraction design is the problem. The strong model could be the owner's own ChatGPT or Codex account (public AMI data only, owner approval needed for any sign-in) or, on this public data, a Claude session. A local 9B model (about 5.7 GB at Q4, partial GPU offload on 6 GB, several times slower) is the other candidate and needs a download of roughly 6 GB, which needs the owner's OK.
