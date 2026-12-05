### A-1330 — 2026-12-02 — Codex Desktop — Runtime-smoke usage row ended before task completion

- **Agent:** Unattributed (GPT-6 Luna, High effort, Windows Codex Desktop on Regiurn)
- **What failed:** The first runtime-smoke usage row used the 01:52 allowance reading as its end observation, but I continued task closeout until 01:54. The latest meter then showed 96% five-hour and 89% weekly remaining, rather than 97% and 89%.
- **Evidence:** `agents/usage-log/2026-12-02-regiurn-runtime-smoke.md` records the 01:52 reading; the usage tool returned 4% five-hour and 11% weekly used at 01:54.
- **Cause:** I recorded the end observation before the task had fully ended.
- **Impact:** The first row understates the rounded five-hour account-level decrease by one percentage point.
- **Correction / remaining risk:** Added a final-observation row at 01:54, leaving the earlier published row unchanged. Shared-account usage remains unallocatable to this task.
- **Attribution note:** Agent identity is omitted to comply with the repository's no-agent-names rule.
