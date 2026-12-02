### A-1330 — 2026-12-01 — Codex — Git status check rejected worktree ownership

- **Agent:** Codex (Luna, High; Windows Codex Desktop)
- **What failed:** Ran a Git status command in the task worktree without first setting the per-command `safe.directory` override. Git rejected the worktree because its owner SID differs from the current process SID.
- **Impact:** The initial status and head commands failed; no repository data was changed. A subsequent read-only check with a per-command override succeeded.
- **Correction / remaining risk:** Use `git -c safe.directory=<worktree>` for further Git commands in this worktree. No global trust setting was changed. Low.
