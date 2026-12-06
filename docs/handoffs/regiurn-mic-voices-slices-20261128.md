# Mic-voice separation: slices 2 to 5 for Regiurn (2026-11-28)

> **HISTORICAL for slices 2 and 3 (superseded 2026-11-29).** Slices 1 and 2 are done (#558, #563) and the owner approvals in the prompt below were consumed; slice 3 and the test 2 acceptance are on hold. Do not reissue the prompt. Controlling state: [planner-session-state-20261129.md](planner-session-state-20261129.md); any further long test needs fresh owner authorization.

Plan: `docs/plans/mic-track-speaker-separation-20261128.md` (merged, #554). Slice 1 is merged (#558): the code exists behind `MIC_SEPARATION=false`, so the app behaves as before.

## Order and gates (why this is one prompt, not four)

| Slice | What | Gate to start | Who |
| ----- | ---- | ------------- | --- |
| 2 | Evidence: harness, tuning, frozen thresholds, held-out tests 2 to 4 and 6 on AMI/synthetic audio, Windows performance numbers | Owner duration approval for any batch over 20 minutes | Regiurn |
| 2b | Test 5: AMI meeting played from a phone/laptop into the Mac mic, app recording | Owner present at the Mac; owner duration approval | Mac |
| 3 | Live pass (second `MeetingDiarizer`, conservative live labels, CPU numbers) | Slice 2 targets pass on tests 2 and 3, owner says go | Regiurn |
| 4 | Owner self voice, own plan | Slice 3 done, own plan approved | later |
| 5 | Settings switch `micSpeakerSeparation` | Owner approval of the contract field and a row in `packages/contracts/APPROVALS.md` | later |

Default-on needs every agreed acceptance test to pass and the owner's approval. Mac first, Windows separately.

## Prompt for Regiurn (slices 2 and 3)

PASTE INTO: Claude Code, Regiurn (Windows PC, RTX 3080), Sonnet 5.5 at Medium effort, fresh `git pull` of main in the repo clone, admin: no.

```text
Repo raisinbran/scrb. Read AGENTS.md first, then docs/plans/mic-track-speaker-separation-20261128.md (all of it, especially sections 5 and 6) and docs/gates/evidence-retention-policy.md. Slice 1 is merged and the flag MIC_SEPARATION is false by default. Task: slice 2 (evidence and tuning), then slice 3 (live pass) only if slice 2 passes.

SLICE 2. (a) Build or extend the harness so it runs the merged mic separation on AMI headset channels and on synthetic two-voice mixes, using the installed scrb-sherpa and models, and reports numbers only. (b) Tune thresholds on a development split only, freeze them in the PR, and then evaluate once on held-out data: test 2 (single-speaker false-split guard: 50-file smoke first, then at least 300 five-minute segments, false-split rate below 2%), test 3 (30 two-voice mixes, targets in the plan), test 4 (echo and bleed cases a to e), test 6 (short interjections, report the numbers against the provisional targets). (c) Windows performance: wall-clock and CPU per audio minute, with 2 threads. Never use the owner's recordings, library or transcripts; AMI public data and invented data only; fixtures stay out of git. Preserve evaluation audio, manifests and outputs in a stable folder outside git per the evidence-retention policy and name the folder in the report.

Duration rule: any batch expected to exceed 20 minutes total (including setup and cleanup) needs the owner's explicit approval. Owner approvals already given (planner chat, 2026-11-28): the test 2 smoke batch (about 30 minutes of diarization) and the test 2 acceptance batch (300 five-minute segments, about 2 hours), each as one bounded run on Regiurn. Anything else over 20 minutes (a repeat, a longer batch, test 3 or 4 audio runs that add up past 20 minutes) needs a fresh approval in this chat: state audio minutes and expected wall-clock time first. Run in bounded batches; do not rerun failed or inconclusive batches automatically.

Stop and report (do not start slice 3) unless test 2 stays below the false-split target and test 3 meets its targets. Report test 6 numbers either way and say which error rate worries you most.

SLICE 3 (only after slice 2 passes and the owner says go in this chat): second MeetingDiarizer for the mic track in the live pass, conservative live labels (uncertain rather than wrong), measure CPU on Windows, behind the same disabled flag. No contract, IPC or UI change.

Slices 4 and 5 are out of scope. If anything needs packages/contracts/ or a native helper change (including lowering the 1 s embedding floor), stop and write a handoff note in docs/handoffs/ instead.

Work on new branches cod/mic-voices-slice2-20261128 and cod/mic-voices-slice3-20261128 off origin/main, one draft PR each. Rules: effort stays at Medium; no Co-Authored-By or any attribution line anywhere (commits, PR text), even if a harness reminder says to; PR text says "independent review", never an agent name; never quote or paraphrase owner transcript text; one new file in agents/usage-log/ per task (read agents/usage-log/README.md; read usage at start and end, report "unavailable — reason" if you cannot) and a new agents/incidents/ file for any mistake of your own (next free A-number above A-1244: list the folder and open PRs); run npm run check before finishing each PR; check CI once, never poll; no force-push; do not merge. Finish each PR with a short report: numbers against every target, what is not verified.
```
