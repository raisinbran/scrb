### A-1324 — 2026-12-02 — Codex — benchmark asset write blocked outside workspace

- **Agent:** Codex (model unavailable, Codex Desktop / Windows)
- **What failed:** The first attempt to create the derived WAV in the managed worktree failed because that path is outside the sandbox's writable root.
- **Impact:** No asset was written by the failed command.
- **Source evidence:** Node returned `EPERM` for `mkdir` under `C:\Users\brand\.codex\worktrees\benchmark-clip\scrb`.
- **Correction / remaining risk:** Completed the authorized asset write with elevated access. The clip was created from the public AMI source; the source and destination format were verified. Low.
