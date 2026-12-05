### A-1526 — 2026-12-02 — Codex — first staging attempt lacked worktree index permission

- **Agent:** Codex (GPT-6 Luna, High effort, Windows Codex Desktop)
- **Status / attribution:** Confirmed environment-permission miss; no tracked content was lost.
- **What failed:** A normal `git add` returned `fatal: Unable to create 'C:/Users/brand/Documents/GitHub/scrb/.git/worktrees/digital-silence-warning/index.lock': Permission denied` because the sandbox exposes `.git` read-only.
- **Impact:** The files were not staged by that call.
- **Correction / remaining risk:** After the owner explicitly asked to fix Git permissions, one elevated `git add` succeeded and staging/commit/push completed. Low.
- **Numbering history:** Originally A-1327 in PR #657; renumbered after merging main.
