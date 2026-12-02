### A-1323 — 2026-12-01 — Codex — invalid running-summary argument during 8a

- **Agent:** Codex (Luna, High; Windows Codex Desktop)
- **What failed:** I called `update_running_summary` with a `headings` field instead of the documented `labels` field. The call was rejected.
- **Impact:** One failed summary update; no repository state changed.
- **Correction / remaining risk:** Read the tool schema and submitted the valid labels. Low.
