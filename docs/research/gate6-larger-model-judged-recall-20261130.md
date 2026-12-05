# Gate 6 fresh set: judged recall and a larger-model comparison (2026-11-30)

**Provisional. No gate target changes.** Numbers and categories only; no transcript or reference text. Mapping files, outputs and the model stay outside git (`scrb-gate6-fresh`, `scrb-dev-assets`). Owner approved both parts on 2026-11-30: the judged scoring, and one larger-model run with a one-time model download. Same 100-item fresh reference as the [control results](gate6-fresh-control-results-20261130.md); it is a draft by one agent reader, not owner-checked.

## 1. Judged recall on the 9B control

The second reader's per-item labels (23 covered, 7 partial, 7 omitted of the 37 matcher misses) were imported as verdicts with the [judged-recall scorer](gate6-judged-recall-scorer-20261130.md). A label for a reference sentence was recorded against the best-ranked candidate output item, because the reader did not record which item they meant.

| Measure                      |             Control (9B) |
| ---------------------------- | -----------------------: |
| Word-overlap rule            |                   63/100 |
| Judged, covered only         |                   85/100 |
| Judged, covered plus partial |                   91/100 |
| Second reader's own figure   | 86/100 (93 with partial) |

The import reproduces the reader's figure to within one covered item and two with partials. Two reference sentences (IS1007d, ES2006c) have no candidate pair under the scorer's kept pairs, so the reader's verdict cannot be attached to them; this is the gap the design note predicted.

**Item-level agreement between the two readers could not be computed.** The first reader's labels exist only as per-meeting counts, not per item, in the notes and folder. The earlier bound stands: at most 30 of 37 three-way labels agree and at least 7 differ. Both readers are the same model family as the reference drafter.

## 2. Larger model against the control

**Model choice.** The GPU is an RTX 3080 with 12 GB (about 10 GB free after the desktop). The Qwen3.5 family has no size between 9B and 27B, and 27B at Q4 is about 16 GB, so it would not fit. Chosen: Qwen3-14B Q4_K_M (Apache 2.0, 9.0 GB, previous generation of the same vendor). It loaded fully on the GPU at the default settings (about 11.7 GB in use). **This is a larger model from an older generation, so the comparison confounds size with generation.**

**Run.** Same pipeline and settings as the control (current settled wording, coverage window 8,000 characters, no narrative, each meeting in its own process into an empty folder, so cache off), one run, 8 meetings, 23 minutes in total (control: 13 minutes). A sanity re-run of one control meeting on this build was byte-identical to the stored control output, so the arms differ only by model. The only code change is environment overrides for the server path, model file and GPU layers in `eval/run.ts`.

| Measure                                                    |     Control 9B |      Qwen3-14B |
| ---------------------------------------------------------- | -------------: | -------------: |
| Word-overlap rule recall                                   |         63/100 |         55/100 |
| Judged recall, covered                                     |         85/100 |         74/100 |
| Judged recall, with partial                                |         91/100 |         86/100 |
| Firm reference items covered (judged)                      |          57/62 |          52/62 |
| Output items (actions, decisions)                          | 514 (175, 339) | 451 (151, 300) |
| Output items matching a reference sentence by the 50% rule |    106 (20.6%) |     87 (19.3%) |
| Open questions listed                                      |             50 |             73 |
| Rejected / retries                                         |          7 / 0 |          4 / 1 |
| Extraction time                                            |          778 s |        1,366 s |

Judged items gained by the 14B model: 8; lost: 19 (rule version: 9 gained, 17 lost). Losses fall mostly in ES2009c (5), TS3011c (4) and TS3007c (3).

**Result: no improvement.** The larger model scored 11 items lower on judged recall and 8 lower on the rule, far outside the plan's +4-item bar in the wrong direction, with precision about the same (slightly lower) and extraction 1.75 times slower. It emitted fewer items overall, which fits fewer details extracted rather than more.

**Judging caveat.** The 14B verdicts for the 35 reference sentences the rule did not match were given by one agent reader (a third reader, same model family as the drafter and the other readers) using the control readers' strictness; verdicts already recorded for identical output text were reused. The 14B arm was judged once and not cross-checked, so its judged figure carries at least a few items of uncertainty; the raw rule figure does not.

## What it supports

- The larger-model lever, tried in its only form that fits this GPU, did not recover the missed items. Capacity of the 9B model as the binding limit remains unproven, but it is not supported by this result; a 27B-class model of the same generation cannot be tested on this GPU at Q4.
- Judged recall on the control is 85 to 91 of 100 against the 80% bar, while the rule says 63. Whether to restate the gate on judged recall remains the owner's decision, as the plan says.
- Limits: one run per arm, one reference drafted by an agent, readers from one model family.

Usage and reporting: Claude Code on Regiurn (Windows), Sonnet 5.5, effort unavailable (not shown to this session); quota meters unavailable; model download 9.0 GB once.
