### A-1494 — 2026-12-01 — Codex — Storage lock test passed an unsupported fixture argument

- **Agent:** Codex (model and effort unavailable, Windows desktop)
- **Status:** Confirmed test-code type error; no tests ran in that full-check attempt.
- **What failed:** The new locked-staging test passed a destination label to the storage fixture, whose helper takes no arguments.
- **Impact:** `npm run check` stopped during storage-package typecheck; lint and test suites did not start.
- **Correction / remaining risk:** Removed the unused argument and reran the requested full check. Low.
