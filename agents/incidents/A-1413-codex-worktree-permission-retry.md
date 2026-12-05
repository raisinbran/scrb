### A-1413 — 2026-12-04 — Codex — Git metadata permission retries

- **Agent:** Codex (active-turn model and effort unavailable — metadata is not exposed to this session; Mac Codex Desktop)
- **Status / attribution:** Confirmed command setup error; no repository data was lost.
- **What failed:** The first `git worktree add` and the first authorized `git merge origin/main` ran without elevated filesystem permission. The shared `.git` directory denied both writes, including the merge's `ORIG_HEAD` update.
- **Impact:** Neither command updated Git state; no repository data was lost.
- **Correction / remaining risk:** Retried both authorized operations with elevated permission. The isolated PR worktree and merge commit were created successfully. Low.
