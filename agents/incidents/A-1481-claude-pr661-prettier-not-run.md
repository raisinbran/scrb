### A-1481 — 2026-12-04 — Claude — Prettier was not run before pushing the Recordings PR

- **Agent:** Claude (Sonnet 5.5, owner Mac, Claude desktop app)
- **Status:** Confirmed minor; caught by CI on the first push.
- **What failed:** I ran `npm run check` before pushing PR 661, which does not include the CI step "Check Prettier on changed TypeScript". Two edited UI files were not formatted, so both `check` jobs failed.
- **Impact:** One failed CI run and one extra commit; no code behaviour changed.
- **Correction / remaining risk:** Formatted the two files and pushed. Now running `prettier --check` on the changed files before each push. Low.
