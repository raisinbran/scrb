### A-1243 — 2026-11-28 — Claude — Usage meter not read at task start

- **Agent:** Claude Code (Sonnet 5.5, Medium)
- **Attribution:** Confirmed self-induced reporting omission on the vocabulary correction-pass plan task.
- **Evidence:** `get_usage` was first called near the end of the task; no start reading exists. The usage row records the start as unavailable.
- **Impact:** Per-task allowance change cannot be computed. No technical effect.
- **Correction:** Read `get_usage` as the first step of every task.
- **Remaining risk:** None for the plan content.
