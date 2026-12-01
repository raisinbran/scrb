### A-1331 — 2026-12-01 — Codex — Patch construction errors during final edits

- **Agent:** Codex (model and effort unavailable, Windows desktop)
- **Status:** Confirmed tool-call construction errors; no unintended file changes.
- **What failed:** Several `apply_patch` calls had malformed end markers or context, so the tool rejected them before applying the intended documentation and test edits.
- **Impact:** One line of documentation and a focused test adjustment took extra attempts. Rejected patches changed no files.
- **Correction / remaining risk:** The corrected patches applied; focused tests, typecheck and lint pass. Low.\n