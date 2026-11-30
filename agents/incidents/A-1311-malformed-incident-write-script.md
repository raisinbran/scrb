### A-1311 — 2026-11-17 — Codex / BCHEN-W10 — malformed incident-write script

- **Agent:** Codex (BCHEN-W10)
- **What failed:** The first PowerShell record-write call failed during JavaScript parsing because Markdown backtick delimiters inside the command string closed its template literal.
- **Impact:** The shell did not run and no files changed in that attempt.
- **Agent-controlled cause:** Embedded unescaped delimiters in the command wrapper.
- **Correction / remaining risk:** Removed the conflicting delimiters and resubmitted the record write. Low.