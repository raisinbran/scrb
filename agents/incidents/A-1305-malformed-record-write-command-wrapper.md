### A-1305 — 2026-11-16 — Codex / BCHEN-W10 — malformed record-write command wrapper

- **Agent:** Codex (BCHEN-W10)
- **What failed:** The first attempt to submit the PowerShell record update failed during JavaScript command construction because a template-literal delimiter was unescaped. The shell never ran.
- **Impact:** No files changed in that attempt.
- **Agent-controlled cause:** Used a JavaScript template literal around PowerShell content containing delimiter characters.
- **Correction / remaining risk:** Removed the conflicting delimiters and wrote the two intended incident records and usage-row correction successfully. Low.