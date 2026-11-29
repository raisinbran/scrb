### A-1244 — 2026-11-28 — Claude — Usage meter not read at task start

- **Agent:** Claude (Sonnet 5.5, Mac desktop app)
- **Attribution:** Confirmed self-induced: the start-of-task get_usage reading required by AGENTS.md was skipped on the fix-audio-missing-warning task.
- **Evidence:** The first usage row for this task carried "unavailable — not read" for start and end; get_usage was available and worked at the end of the review-fix round.
- **Impact:** No start percentages exist for this task, so its allowance cost cannot be compared; owner-visible accounting is incomplete.
- **Correction:** End values read after the review fixes and recorded in the usage row; start values stated as missed.
- **Remaining risk:** Start values cannot be recovered. Shared-account overlap with other sessions is unknown.
