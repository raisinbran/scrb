### A-994 — 2026-11-30 — Codex — AMI replay invented test expected one extra row

- **Agent:** Codex (model and effort unavailable, Windows desktop)
- **Status:** Confirmed agent error; no production-code defect.
- **What failed:** `npm test -- scripts/ami_overlap_replay.test.mjs` failed because the invented fixture creates one split mic turn and one remote turn (3 rows total), while the assertion expected 4. Vitest reported `expected 3 to be 4`.
- **Impact:** One test run failed; no AMI transcript data or production code was changed.
- **Correction / remaining risk:** Correcting the assertion to 3 and rerunning only this failing test, as authorized by the task brief. Low.
