### A-1323 — 2026-12-02 — Codex — branch ref write blocked by sandbox

- **Agent:** Codex (model unavailable, Codex Desktop / Windows)
- **What failed:** Creating `codex/benchmark-clip` and later checking out the unchanged backend source for test-only line-ending normalization could not write the shared repository metadata.
- **Impact:** The first branch-creation and line-ending-normalization attempts did not change the branch or source file.
- **Source evidence:** Git returned `Unable to create ... refs/heads/codex/benchmark-clip.lock: Permission denied` and later denied `.git/worktrees/scrb2/index.lock`.
- **Correction / remaining risk:** Repeated the branch creation and source normalization/restoration with approved elevated access after applying the command-scoped owner-check setting; verified the branch base and that the backend file has no content diff. Low.
