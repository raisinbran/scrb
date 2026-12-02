### A-1322 — 2026-12-02 — Codex — managed worktree rejected by Git owner check

- **Agent:** Codex (model unavailable, Codex Desktop / Windows)
- **What failed:** Git refused to operate in the managed worktree because its owner SID differed from the command runner's SID.
- **Impact:** Branch creation was delayed; no repository data was changed by the refused command.
- **Source evidence:** Git reported a dubious-ownership error and identified the worktree owner and current SIDs.
- **Correction / remaining risk:** Used a command-scoped `safe.directory` setting for this exact checkout; did not change global Git configuration. Low.
