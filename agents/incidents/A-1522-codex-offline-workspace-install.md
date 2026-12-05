### A-1522 — 2026-12-02 — Codex — offline workspace install lacked a cached package

- **Agent:** Codex (GPT-6 Luna, High effort, Windows Codex Desktop)
- **Status / attribution:** Confirmed setup-command failure; no source or lockfile change.
- **What failed:** `npm install --package-lock=false --ignore-scripts --offline` stopped with `npm error code ENOTCACHED` because `https://registry.npmjs.org/@eslint%2fjs` had no cached response.
- **Impact:** The first attempt did not install worktree dependencies. No package files were changed.
- **Correction / remaining risk:** A subsequent `npm ci --ignore-scripts` installed the exact lockfile dependencies successfully. Low.
- **Numbering history:** Originally A-1323 in PR #657; renumbered after merging main.
