### A-993 — 2026-11-30 — Codex — AMI replay test was outside configured Vitest includes

- **Agent:** Codex (model and effort unavailable, Windows desktop)
- **Status:** Confirmed agent error; the test command did not execute any test cases.
- **What failed:** The initial Vitest filter selected no tests because the invented-data test was outside the repository's configured test include set. Vitest reported `No test files found`.
- **Impact:** The first test-selection attempt provided no test coverage and took one short command run.
- **Correction / remaining risk:** Moved the invented-data test into the configured script-test set. The corrected test was then discovered and run; its separate assertion issue is recorded in A-994. Low.
