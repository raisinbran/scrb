### A-1332 — 2026-12-02 — Codex — PR worktree probe ran in the wrong checkout

- **Agent:** Codex (model and effort unavailable from session metadata; Windows Codex Desktop)
- **What failed:** I supplied `git -c safe.directory=<path>` but omitted `-C <path>`, so the probe read the current checkout instead of the PR 640 worktree.
- **Impact:** The output briefly showed the current main checkout as if it described PR 640. No files or refs changed; I did not rely on that result.
- **Correction / remaining risk:** Repeated the read with both the per-command safe-directory setting and explicit `-C`, then confirmed PR 640 through GitHub. Low.
