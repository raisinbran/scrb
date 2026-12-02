### A-1338 — 2026-12-02 — Codex — evidence-line diagnostic kept a removed local variable

- **Agent:** Codex (model and effort unavailable from session metadata; Windows Codex Desktop)
- **What failed:** After changing the diagnostic to support multiple evidence lines, I left one text-only diagnostic expression referring to the removed single-line local. The targeted tests and outline typecheck caught it.
- **Impact:** Two targeted tests and the outline typecheck failed before any model run.
- **Correction / remaining risk:** The diagnostic now reads the first evidence line from the normalized line list. The failing test file and typecheck are being rerun. Low.
