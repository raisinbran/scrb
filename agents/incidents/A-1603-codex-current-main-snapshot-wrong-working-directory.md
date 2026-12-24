### A-1603 — 2026-12-24 — Codex — current-main snapshot script used wrong working directory

- **Agent:** Codex (model and effort unavailable, Windows desktop)
- **What failed:** A temporary-clone preparation script ran from the source checkout instead of the clone, so its repository search returned no matches and stopped before modifying the clone.
- **Impact:** One snapshot attempt failed; the temporary clone remained unchanged.
- **Correction / remaining risk:** Set the process working directory to the temporary clone before running its search and edits. No remaining risk.
