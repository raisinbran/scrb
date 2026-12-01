### A-1335 — 2026-12-01 — Codex — PR diagnostics call used an abbreviated head SHA

- **Agent:** Codex (model and effort unavailable, Windows desktop)
- **Status:** Confirmed tool-input error; no GitHub state changed.
- **What failed:** I made two read-only PR diagnostics calls with invalid `headRevision` values: first an abbreviated prefix, then a mistyped 40-character SHA.
- **Impact:** Both calls returned validation or stale-PR errors; neither changed GitHub state.
- **Correction / remaining risk:** Copied the exact current head SHA from the PR response. The diagnostics call succeeded and showed no checks or statuses. Low.
