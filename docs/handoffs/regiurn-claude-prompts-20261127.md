# Claude Code prompts for Regiurn (2026-11-27)

> **HISTORICAL, NOT EXECUTABLE (superseded 2026-11-29).** Do not paste or run anything below. Controlling state: [planner-session-state-20261129.md](planner-session-state-20261129.md). Effort, owner-data and long-test rules there and in AGENTS.md override this text; any further long test, model run or download needs fresh owner authorization, and earlier approvals recorded here are consumed or expired. Kept as dated history only.

Both are independent: open two Claude Code sessions on Regiurn, one per prompt. Neither needs you to be present.

## Prompt A: N2 corrected-scorer validation

PASTE INTO: Claude Code, Regiurn (Windows PC, RTX 3080), Sonnet 5.5 at Medium effort, repo clone on Regiurn (fresh `git pull` of main), admin: no.

```text
Repo raisinbran/scrb. Read AGENTS.md first, then docs/research/agenda-notes-n2-stage1-20261125.md (the last sections: corrected scorer and its recommendation). Task: do the recommended next step, in this order. (1) With no model run, read a sample of the 17 refused decision claims on the invented meetings and judge whether each is a correct paraphrase. (2) Validate a looser claim-matching rule (or a line-anchored match) against the adversarial suites, and tune tau/weights, so the scorer neither refuses correct paraphrases nor credits wrong ones. Report credit counts on the adversarial suites (must stay at 0) and the recovered paraphrases. Use invented data only: never the owner's recordings, agendas or notes. Any model run uses the existing local Qwen setup on this PC; do not download anything new. Work on a new branch cod/n2-scorer-validation-20261127 off origin/main, one draft PR, docs plus scorer changes under packages/outline/eval/model-test/ only (no IPC, UI, storage, contracts or Electron). Rules: effort stays at Medium; no Co-Authored-By or attribution lines anywhere; PR text says "independent review", never an agent name; never quote or paraphrase owner transcript text; one new file in agents/usage-log/ (read agents/usage-log/README.md) and a new file in agents/incidents/ for any mistake of your own; run npm run check before finishing; check CI once, never poll. Finish with a short report: what you tried, numbers, what is still not established.
```

## Prompt B: V-b1 noise filter (scratch mic filtering, synthetic tests)

PASTE INTO: Claude Code, Regiurn (Windows PC, RTX 3080), Sonnet 5.5 at Medium effort, repo clone on Regiurn (fresh `git pull` of main), admin: no.

```text
Repo raisinbran/scrb. Read AGENTS.md first, then docs/plans/noise-filter-plan-20261125.md and docs/research/noise-bleed-harness.md (the merged V-b0 harness). Task: slice V-b1 only: cross-platform echo/noise wrapper applied to a scratch copy of the mic track for the final pass, with synthetic WER, echo and double-talk tests against the plan's pass/fail targets. The untouched mic and meeting originals must never be modified; process disposable copies only. Use public AMI fixtures and the invented deterministic echoes from V-b0; never the owner's recordings or library. No physical playback, speaker tests, live-path (V-b2) work or contract edits. If the plan's license/pin decision for the filter library is not settled, stop and report instead of choosing. Work on a new branch cod/v-b1-noise-filter-20261127 off origin/main, one draft PR. Rules: effort stays at Medium; no Co-Authored-By or attribution lines anywhere; PR text says "independent review", never an agent name; never quote or paraphrase owner transcript text; one new file in agents/usage-log/ (read its README) and a new agents/incidents/ file for any mistake of your own; run npm run check before finishing; check CI once, never poll. Report numbers against each target, and say what is not verified.
```
