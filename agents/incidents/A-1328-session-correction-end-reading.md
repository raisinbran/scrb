### A-1328 — 2026-12-02 — Codex Desktop — Final usage observation changed after closeout row

- **Agent:** Unattributed (GPT-6 Luna, High effort, Windows Codex Desktop on Regiurn)
- **What failed:** The final closeout row for the session-model correction recorded the 00:05 allowance observation, but the correction task continued. The later task-end reading at 00:06 showed 49% five-hour remaining instead of 50%; weekly remained 92%.
- **Evidence:** `agents/usage-log/2026-12-02-session-model-correction-closeout.md` records the 00:05 reading; the usage tool returned 51% used / 8% used at 00:06.
- **Cause:** I treated the 00:05 observation as final before the task had actually ended.
- **Impact:** The correction task's earlier closeout row understates the five-hour account-level change by one rounded percentage point.
- **Correction / remaining risk:** Added a separate final-observation row with the 00:06 reading and left both published rows unchanged. Shared-account usage remains unallocatable to this task.
- **Attribution note:** Agent identity is omitted to comply with the repository's no-agent-names rule.
