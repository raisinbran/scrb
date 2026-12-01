### A-992 — 2026-11-30 — Codex — AMI overlap replay stopped by Git ownership and index permissions

- **Agent:** Codex (model and effort unavailable, Windows desktop)
- **Status:** Confirmed agent error; task stopped before implementation.
- **What failed:** Git refused a read-only inspection of another existing worktree with `fatal: detected dubious ownership in repository`; it reported that the worktree owner SID differed from the current session SID (values omitted). A separate branch-creation attempt in the primary checkout failed because Git could not create its lock file (`Permission denied`).
- **Impact:** No branch, script, test, report, commit, or draft PR was created. The requested replay and export check remain undone.
- **Correction / remaining risk:** Stopped access to the other worktree and did not change Git trust settings. At that point the primary checkout was left unchanged, including its pre-existing untracked build artifact. Low.
