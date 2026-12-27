### A-1615 — 2026-12-26 — Claude — The full check was run on a clone without enough history

- **Agent:** Claude (model not recorded, Claude Code cloud session)
- **What failed:** `npm run check` stopped at `check:boundaries`, which compares with `origin/main`. The cloud clone was shallow and had no common commit with `main`.
- **Impact:** One full check repeated, about 3 minutes. No effect on the product or on any published result.
- **Correction / remaining risk:** Fetched the full history; the repeated check passed. A cloud session that clones with `--depth 1` meets the same error until it runs `git fetch --unshallow`.
- **Evidence:** PR 812 usage row, `agents/usage-log/2026-12-26-pr812-live-gpu-error-fix.md`.
