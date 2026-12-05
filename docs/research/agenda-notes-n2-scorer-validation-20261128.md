# N2 scorer validation: blocked claim audit and model-free calibration

**2026-11-28 | Base `89c2a4c9` | Invented data only | INCONCLUSIVE.** Follow-up to [N2 stage 1](agenda-notes-n2-stage1-20261125.md). No inference, embedding model, Mac execution or private-data access. The frozen scorer defaults remain unchanged. This is not permission to advance N3–N5.

## 1. The 17 rejected claims: not adjudicable from retained evidence

Stage 1 reports 24 correctly kind/topic-classed decisions with valid original citations; 7/36 credited, 17 refused solely by similarity (0.649–0.687). The corrected 24/36 counts evidence-line coverage and matching values, not claim meaning.

Source audit at the base SHA: `agenda-compare.ts` retains backend responses in the in-memory `raws` array, but writes aggregate citation shapes, rows and `dump` into the result JSON. `dump` explicitly skips facts with `why === 'ok'`. The 17 decisions all had OK verification, and `decDiag` contains numbers/indices, not claim text. The repository and report do not contain their rewritten text; the saved numeric result alone is insufficient. Independently saved raw response logs on the original machine, if any, were not accessible.

**Manual adjudication: 0/17 assessed; 17/17 unknown.** Recover the saved invented-only generated claims, reference, and evidence spans for seeds 19–30 (with seed/fact index and original similarity) if they exist. Regenerate gold references with `synthMeeting` without a model; classify each pair correct / wrong / ambiguous and record the reason (meaning, owner/role, value/date, polarity, qualification). If responses were not retained, a new inference run requires separate owner approval; no such run was attempted. A future approved run should preserve the synthetic claims before discarding the in-memory responses. Never copy any owner data into this workflow.

## 2. Model-free sensitivity experiment

Ran the runtime logic of the source-pinned scorer/suite functions in an isolated JavaScript environment after removing TypeScript-only syntax; this was exploratory, not a TypeScript build or repository check. The first type-stripping attempt failed to parse; corrected once. Single-threaded, about 5 seconds for the sweep, using the existing deterministic character-trigram stand-in, **not MiniLM**. No model inference. The actual embedding model/threshold combination remains unvalidated.

Grid: embedding weights 0.50, 0.65, 0.80, 1.00 (word weight = 1 minus embedding weight); tau 0.30 through 0.90 in steps of 0.01. Existing fixed stratified split; selection uses tuning only: zero adversarial, contradiction and irrelevant credits, duplicates exactly once, then maximize paraphrase recall, break ties by higher tau then lower embedding weight. All 244 configurations passed the tuning negative/duplicate checks; selected tau **0.79**, weights **0.80/0.20**, tuning paraphrases 10/10. Evaluate that fixed candidate once on held-out suites; do not retune against the held-out result.

| Metric                           | Historical tau 0.79, weights 0.50/0.50 (trigram, held out) | Candidate tuning | Candidate held out |
| -------------------------------- | ---------------------------------------------------------: | ---------------: | -----------------: |
| Correct paraphrases              |                                                       6/10 |            10/10 |               8/10 |
| Contradictions credited          |                                                        0/8 |              0/7 |                0/8 |
| Irrelevant claims credited       |                                                        0/8 |              0/7 |                0/8 |
| Duplicates credited exactly once |                                                        5/5 |              5/5 |                5/5 |
| Adversarial false credits        |                                                       0/42 |             0/42 |               0/42 |

All seven adversarial categories (swapped owner, swapped number, flipped negation, wrong role, wrong date, action inversion, wrong-action date) had 0/6 credits each on each candidate half. Net held-out paraphrase credit rose by two, but **8/10 = 80%, below the frozen 85% general-suite bar**; two correct suite paraphrases remain refused. These are not the historical 17. Zero false credit on a finite suite is not proof against other wrong meanings, especially a different vendor, hiring role or decision status at the right line. Do not adopt the candidate or line-only credit.

## 3. Reproduce and next step

The diagnostic adds an explicit optional embedding weight to matching and the suite helpers; existing default weights and tau, citation/fact checks, one-to-one assignment and campaign decision logic remain unchanged. From `packages/outline` with installed dependencies, run `node --import tsx eval/model-test/agenda-calibration.ts` (equivalent to `npx --no-install tsx eval/model-test/agenda-calibration.ts`; one sequential scorer process, no model, fixed invented suites, JSON counts only; expected exit 1 for the failed bars). The original exploratory execution was not this command. The original head's CI passed after one retry of an unrelated Windows smoke test; it did not execute this entry point. The review correction adds `test/model-test/agenda-calibration.test.ts` in the existing test directory so normal unit-test CI discovers it. It checks the supported-pair weight override, default equivalence, invalid weights before embedding in both wrappers, and invokes the exact documented command once, recording JSON counts and asserting the expected exit and result. The new test has a bounded 30-second child-process timeout; it does not download a model or retune against held-out results. The cloud checkout still cannot resolve GitHub, so the exact command, updated test and full `npm run check` are not locally verified. Fresh exact-head CI must confirm the counts and normal register check before independent re-review; a discrepancy is a failed test, not a reason to adjust the expected counts without investigation.

Next: recover and judge the 17 before choosing a new rule. On fresh invented tuning and held-out cases, include same-line wrong subject/action/qualifier, not just wrong value; validate with the actual approved embedder before any private campaign. Keep N3–N5 held. No model run without approval, no long or all-core load on the Mac.

## 4. Claim read and scorer validation on regenerated claims (2026-11-28, Regiurn, invented data only)

**Regeneration.** The 17 claims were not retained, so the 14B two-pass run was repeated once on invented seeds 19-30 (Qwen2.5-14B-Instruct Q4_K_M from the existing local setup, `-c 12288 -ngl 30`, MiniLM, tau 0.79, no AMI; about 24 minutes, one run). It reproduced the stage 1 diagnostic exactly: 24 of 36 gold decisions kept as an ok decision on the right topic, 7 credited by the original scorer, 17 refused, similarity of the refused 0.649 to 0.687. `decisionDiag` can also keep claim, reference, evidence-line text, similarity and credit per kept decision, but only with the explicit `--synthetic-text` flag, on invented seeds, with `--out` outside any git checkout; the text goes to the output file, never stdout, and the default stays numbers only.

**Claim read (17 of 17, no sampling).** Every refused claim is correct. Each repeats the evidence line almost word for word and says what the reference says: 8 are "decided not to hire a role this quarter" against "no role will be hired this quarter" (negation matches, role matches), and 9 are "agreed to cut a budget line to an amount" against "line budget cut to amount" (line and amount match). Zero wrong, zero ambiguous. The claims are near copies of the line, not paraphrases, and the scorer refuses them because the reference is a short noun phrase: the cosine is about 0.77 and the stemmed-word F1 is low. The 7 credited claims are the same two templates with closer wording, so the 24 are one kind of claim, not 24 independent cases.

**Why the adversarial suites could not settle tau.** MiniLM over the existing general and adversarial suites (84 adversarial pairs, tuning plus held out): credited adversarial pairs, contradictions and irrelevant pairs are 0 at every tau from 0 to 0.90 and every weight tried (0.3, 0.5, 0.65, 0.8, 1), and paraphrase recall is 10/10 on both halves. The suites are blocked by the citation and fact checks, not by tau, so "adversarial credit stays 0" says nothing about a lower tau. Do not read it as evidence for one.

**Near-miss test built from the run (new).** `scorer-crosspairs.ts` matches each of the 24 claims, citing its own evidence line, against its own reference (must credit) and against the 15 other distinct references that differ in role, budget line or amount (must not credit; 360 wrong pairs). Credited right pairs (of 24) and credited wrong pairs (of 360), MiniLM:

| Weights, tau                                 |        Right | Wrong |
| -------------------------------------------- | -----------: | ----: |
| 0.5 cosine + 0.5 word F1, tau 0.79 (current) |            7 |     0 |
| same weights, tau 0.64                       |           24 |    10 |
| same weights, tau 0.68                       |            7 |     5 |
| cosine only, tau 0.66 / 0.67                 |           24 |     4 |
| cosine only, tau 0.68                        |           24 |     1 |
| cosine only, tau 0.69 to 0.72                |           24 |     0 |
| cosine only, tau 0.73 / 0.74 / 0.76          | 23 / 22 / 20 |     0 |
| cosine only, tau 0.80                        |            7 |     0 |

At the current weights no tau separates right from wrong (right claims fall below the highest wrong pair). With cosine only, 0.69 to 0.72 credits all 24 and none of the 360. Candidate rule: `wEmbed` 1, tau 0.71 (band midpoint). At that setting the suites give 0 of 84 adversarial credited, 0 contradictions, 0 irrelevant, duplicates once, paraphrase recall 10/10 and 10/10. Decision recall on these meetings would be 24/36 (67%), the same as the corrected line-anchored count, now by claim match. Hallucination is unchanged by a matching change (18/180 in stage 1).

**Not established.** The band was chosen after seeing these 24 pairs, so it is not held out. The 24 are two templates over a handful of roles and lines, and the wrong pairs are the same templates, not free-form wrong claims: the margin (0.68 wrong, 0.73 right drops) is narrow and could move on other wording. Numbers and dates are blocked by the fact check, not by cosine. Same-line wrong subject or qualifier cases and AMI-style speech were not tested, and the stage 1 recall bars (80%) and hallucination (5%) are still unmet. The frozen defaults (`SCORER`, tau 0.79) were not changed; adopting the candidate needs the owner and fresh held-out invented cases. A line-anchored rule cannot be checked against the suites (they have no line numbers); only the near-miss test above exercises it indirectly.
