# Planner session state and next steps (2026-11-29)

Written so a fresh planner session can continue without the old conversation. Numbers only; no owner transcript text.

## Rules that bite every session

- Merge only with an APPROVED independent review at the exact head plus green CI; verify head and CI right before merging. Never self-review (read-only fresh Sonnet Medium reviewer). CHANGES NEEDED goes back to the author for a fix and a fresh review.
- Windows CI has recurring flakes: rerun the failed job once, then report.
- No attribution lines in commits or PRs; "independent review" only in PR text; branches `cod/...`; effort Medium unless the owner permits more; no force-push; sessions never merge.
- First tool call of every new task is `get_usage`; keep both windows for the end-of-task usage row.
- Any test over 20 minutes needs the owner's approval first. Owner recordings and transcripts are never used or quoted. Heavy runs go to Regiurn.
- `packages/contracts/` changes need owner approval plus a row in `packages/contracts/APPROVALS.md` in the same PR.
- Incident numbers: A-1250 (#565, merged), A-1253 (#568). Next free is above A-1253; list `agents/incidents/` and open PR branches first.

## State on main

- Merged this session: #554 and #558 (mic voice plan and slice 1, flag off), #555 (false audio-missing warning), #556 (vocabulary correction plan), #543 (noise filter, off), #562 (Gate 8 numeric evidence), #563 (mic slice 2 evidence), #564 (owner-voice plan), #565 (Gate 8 clock diagnostics).
- Main Windows CI fails at `npm run test:smoke` (also on PRs 567 and 568); earlier main runs passed. Cause unknown, not investigated yet (no session was started for it). Next: read the failed logs, decide flake or regression, smallest fix; nothing touching Electron security settings.

## Open PRs and what each needs

| PR | What | Needs |
| --- | --- | --- |
| 559 | handoff docs, incidents A-1236 and A-1246 | independent review, then merge |
| 560 | N2 scorer validation | **formal independent review: REJECTED at 7939d406** (P1: text diagnostics must be gated to explicit synthetic-only opt-in, numbers-only default, output outside git; P2: adjudication anchoring/reproducibility). Also renumber incident A-1245 to A-1247. Held-out check of the cosine-only candidate stays blocked; defaults must not change without the owner |
| 566 | owner-voice plan storage and wording fixes (Regiurn) | check what it adds on top of merged #564, independent review |
| 567 | self-voice slice 4 interim: identification rule and offline evaluation | **formal independent review: REJECTED at 4f6c217f** (P1: the scorer can count "no owner label" as success, so the 30/30 result is unproven; enrolled no-match can still silently assign You). Fix with fixed-owner scoring recomputed from saved dumps only, no inference reruns; results below are provisional |
| 568 | corrects effort in two merged usage rows, incident A-1253 | independent review; Windows failure is the smoke step |
| 552 | banner redesign | owner tabled it; before V1 |
| 519 | Gate 6 recall diagnosis | review and merge when owner wants it |
| 533 to 536, 385 | dependency bumps | review, one at a time |
| 469 to 477, 515 | accounting PRs | consolidate into one small PR |

## Mic voice separation

- Slice 1 merged, flag `MIC_SEPARATION` off. Slice 2 evidence: smoke 0 of 35 false splits; held-out test 3 failed (20 of 30 detected, WER 17.4%); thresholds stay at shipped defaults; held-out set no longer clean.
- Slice 4 (owner voice), dev mixes only: **provisional, under review (#567 rejected):** "You" is the owner in 30 of 30 mixes by the current scorer, which may count a missing owner label as success (old rule 19 of 30, different data); owner words labelled You 91.9% (target 95%); guest words wrongly You 14.1% overall, 30.2% at 10% guest share (mostly one similar-sounding pair); word error 11.8% (target 10%); owner short turns fail even after tuning (best about 57% correct, 11% wrong, or 5% wrong with 32% uncertain). Three off-by-default rules added in #567.
- Owner decision: stop slice 4 at offline evaluation. Do not plan the 1 s embedding floor (native) or longer enrollment yet; do not tune further on the dev mixes. Next real evidence is test 5 (AMI meeting played into the Mac mic, owner present, owner duration approval).
- Held on purpose: slice 3 (live pass), test 2 acceptance (about 5.4 h), slice 5 UI.
- Approved only at design level: contract additions for the owner voice (three backend methods, optional setting, Settings screen). The `APPROVALS.md` row lands in the implementation PR, and the final contract diff must be re-approved if it differs from the plan text. The plan's two review notes still to apply: change "No contract change is needed ... slices 1 to 3" to say "of the parent plan"; verify the library database file permissions in code.

## Gate 8 (8-hour recording integrity)

- Helper-only 8 h run on the Mac (evidence in `~/scrb-long-run/gate8-8h-20261129`, outside git): audio continuous (5,758 chunks, 0 gaps) but FAIL on the provisional drift limits: net -157.8 ms against 100 ms, worst hour 20.1 ms against 10 ms. About -5 ppm common-mode clock difference; the limits are provisional and uncalibrated.
- #565 merged: helper chunk-log clock keys, stored `helper-health.jsonl`, `scripts/long-run/clock-report.mjs`. Its 5 minute smoke showed 0 drops and about +5.08 ppm on both tracks (real clock difference, not lost audio).
- Open decision for the owner: recalibrate the limits or fix the cause; changing verifier limits needs the owner's approval. Still required by the plan: the installed-app 8 h run on Mac (owner starts it, silent, with a sound marker) and Windows on Regiurn, from a rebuilt app on main. The installed Mac app is behind main.
- Nit left from #565 review: the wording in the clock-report test title and incident A-1250 is physically backwards (a longer host span means the host clock runs fast); numbers and code are right.

## Other V1 items

- Meeting-notes generator: scorer at 8 of 10 against the 85% bar; ChatGPT handles N2/N3 matching; model runs need approval (see #560).
- Vocabulary correction pass: implement per merged plan #556 in slices.
- Gate 6 recall (#519), noise filter targets (V-b1 merged, off, targets failing), licenses (#473 rejected, redo), installed runs V-g/V-h/V-i/V-j, speaker suggestions UI (slice 5), banners (tabled), Windows installed M1 and Gate 3.

## Privacy follow-ups for the owner

- Suspected scam reply on issue #561: owner reports or hides it on GitHub; do not open any attachment.
- Codex cloud sessions added a work-email co-author trailer in another repo; the owner handles GitHub reports, email settings and any history rewrite. Offer to draft an `AGENTS.md` no-attribution rule for that repo only if the owner names it as work for a session.
