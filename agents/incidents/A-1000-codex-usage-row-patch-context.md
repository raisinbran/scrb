### A-1000 — 2026-11-30 — Codex — Usage-row patch context did not match

- **Agent:** Codex (model and effort unavailable, Windows desktop)
- **Status:** Confirmed minor editing error; no files changed by the failed patch.
- **What failed:** An `apply_patch` update for the task usage row expected the older trailing phrase `usage row staged in follow-up commit`; the actual row had already been updated to `usage row staged in final accounting commit`. The patch returned `Failed to find expected lines`.
- **Impact:** No file changes; one short read was required to inspect the current row.
- **Correction / remaining risk:** Applied the final timestamp and disposition update against the exact current row. Low.
