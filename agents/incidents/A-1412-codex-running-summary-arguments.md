### A-1412 — 2026-12-04 — Codex — Running-summary tool arguments

- **Agent:** Codex (active-turn model and effort unavailable — metadata is not exposed to this session; Mac Codex Desktop)
- **Status / attribution:** Confirmed tool-call errors; no application change.
- **What failed:** Three calls to `update_running_summary` used headings the tool rejected.
- **Impact:** The task summary was not updated on those attempts; each call returned an argument error.
- **Correction / remaining risk:** The summary update succeeded with three short headings. No external state changed. Low.
