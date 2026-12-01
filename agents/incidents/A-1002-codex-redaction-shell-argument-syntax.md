### A-1002 — 2026-11-30 — Codex — Redaction shell argument had an unescaped template delimiter

- **Agent:** Codex (model and effort unavailable, Windows desktop)
- **Status:** Confirmed tool-call construction error; no shell command ran and no file changed.
- **What failed:** I wrapped a PowerShell redaction pattern containing literal backticks in a JavaScript template string. The orchestrator returned `SyntaxError: Unexpected identifier 'EPERM'` before executing the command.
- **Impact:** No file change; one additional attempt was needed to construct the command safely.
- **Correction / remaining risk:** Use a properly quoted command string or a structured patch and verify the target before writing. Low.
