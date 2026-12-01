### A-1330 — 2026-12-01 — Codex — Git worktree restore denied

- **Agent:** Codex (model and effort unavailable, Windows desktop)
- **Status:** Confirmed environment restriction; restore made no changes.
- **What failed:** I used `git restore --worktree` to remove formatter-only changes from a file I had edited. The sandbox denied creation of `.git/index.lock` because the Git metadata directory is read-only.
- **Impact:** The requested restore did not happen through Git. The file was subsequently restored from the tracked `HEAD` content using a direct write inside the permitted workspace, then the intended one-line documentation change was reapplied.
- **Correction / remaining risk:** `git diff` shows only the requested documentation change. Low.\n