### A-1360 — 2026-12-01 — Codex — invalid running-summary heading count

- **Agent:** Codex (model unavailable, Windows Codex Desktop)
- **What failed:** During final accounting, I called `update_running_summary` with one heading; the tool requires a pair of headings and returned a validation error.
- **Impact:** One summary update failed; no repository state was changed by that call.
- **Correction / remaining risk:** Retried with two valid headings. Low.
