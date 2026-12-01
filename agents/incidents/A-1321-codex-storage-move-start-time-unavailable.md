### A-1321 — 2026-12-01 — Codex — Task-start clock observation was missed

- **Agent:** Codex (model and effort unavailable, Windows desktop)
- **Status:** Confirmed reporting omission; usage meter was read at task start, but the clock was not.
- **What failed:** I did not capture the supported clock reading alongside the initial quota reading, so the exact task-start timestamp cannot be recovered from an observation.
- **Impact:** The required start time in this task's usage row must be reported as unavailable with this source reason.
- **Correction / remaining risk:** Record the first observed clock time and report the start timestamp as unavailable. Low.
