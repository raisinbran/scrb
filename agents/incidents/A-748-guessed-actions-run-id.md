### A-748 — 2026-11-17 — Codex Desktop / BCHEN-W10 — guessed a GitHub Actions run ID

- **What failed:** I queried a guessed Actions run ID for PR #350 and received a 404.
- **Agent-controlled cause:** I constructed the run ID instead of retrieving it from the exact-head check-run response.
- **Impact:** One unnecessary read-only request; no repository state changed.
- **Correction / remaining risk:** Retrieved the run ID from the verified check-run details URL before continuing diagnostics. Low.
