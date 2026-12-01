### A-993 — 2026-11-30 — Codex — AMI replay test was outside configured Vitest includes

- **Agent:** Codex (model and effort unavailable, Windows desktop)
- **Status:** Confirmed agent error; the test command did not execute any test cases.
- **What failed:** I ran `npm test -- scripts/research/ami_overlap_replay.test.mts`. Vitest reported `No test files found`; the repository config includes `scripts/*.test.mjs`, not tests nested under `scripts/research/` or `.mts` files.
- **Impact:** The first test-selection attempt provided no test coverage and took one short command run.
- **Correction / remaining risk:** Moved the invented-data test to `scripts/ami_overlap_replay.test.mjs`, which matches the configured include pattern. The corrected test was then discovered and run; its separate assertion issue is recorded in A-994. Low.
