### A-996 — 2026-11-30 — Codex — AMI replay lint found unused diagnostic thresholds

- **Agent:** Codex (model and effort unavailable, Windows desktop)
- **Status:** Confirmed script lint error; no production files changed.
- **What failed:** `npm run check` stopped in lint because `MIN_PIECE_MS` and `MIN_PIECE_WORDS` were declared but not used in `scripts/research/ami_overlap_replay.mts`.
- **Impact:** The first full check did not reach the test or register checks.
- **Correction / remaining risk:** Using both values in the replay's piece-size classification, then running lint and the full check. Low.
