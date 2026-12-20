### A-1575 — 2026-12-17 — Stale merge advice for an already merged PR

- **Agent:** Claude (Opus 5.5, Claude Code cloud session)
- **What failed:** A V1 status report at 09:04 UTC told the owner to squash and merge PR #718. The owner had merged it at 09:00:40 UTC. The report used the PR state read about an hour earlier, at the start of the task, and a later status list kept calling #718 ready to merge.
- **Impact:** The owner received wrong information and had to correct it.
- **Root cause and correction:** PR state was not read again from GitHub just before the report. Every report now re-reads each PR it names, and `agents/review-rules.md` section 7 makes that a written rule.
- **Remaining risk:** The rule depends on each session following it; nothing checks it automatically.
