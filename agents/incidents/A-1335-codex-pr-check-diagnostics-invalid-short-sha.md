### A-1335 — 2026-12-01 — Codex — PR diagnostics call used an abbreviated head SHA

- **Agent:** Codex (model and effort unavailable, Windows desktop)
- **Status:** Confirmed tool-input error; no GitHub state changed.
- **What failed:** I passed an eight-character commit prefix to the PR diagnostics tool, which requires the full 40-character SHA.
- **Impact:** That read-only check returned a validation error; the subsequent call with the full head SHA succeeded and showed no checks or statuses yet.
- **Correction / remaining risk:** Used the full head SHA and will continue checking CI. Low.
