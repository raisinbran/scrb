### A-1453 — 2026-12-04 — Claude Code — Formatted a merged file with an unpinned prettier before dependencies were installed

- **Agent:** Claude Code (Sonnet 5.5, effort unavailable, cloud container)
- **Status:** Confirmed; fixed in a follow-up commit.
- **What failed:** I ran `npx prettier --write` before `npm ci`, so it used a different prettier version than the pinned 3.9.10. The merged `backend.ts` was formatted differently from what CI expects, and the first Windows CI run failed on the formatting diff.
- **Impact:** One failed CI run and one extra commit and push.
- **Correction / remaining risk:** Re-ran the CI's own formatting command with the pinned version and pushed. Low; install dependencies before formatting.
