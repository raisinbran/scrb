### A-1321 — 2026-12-02 — Codex — origin fetch blocked by read-only Git metadata

- **Agent:** Codex (model unavailable, Codex Desktop / Windows)
- **What failed:** The first `git fetch origin main` could not create `.git/FETCH_HEAD`.
- **Impact:** Latest `origin/main` could not initially be fetched in the sandbox.
- **Source evidence:** Git returned `error: cannot open '.git/FETCH_HEAD': Permission denied`.
- **Correction / remaining risk:** Diagnosed the sandbox's read-only Git metadata boundary and completed the required fetch with approved elevated access. The fetched `origin/main` was verified at `6ce21464fb51c1f7b544958477b602f010b59911`. Low.
