### A-1303 — 2026-11-16 — Codex / BCHEN-W10 — assumed local npm shim path

- **Agent:** Codex (BCHEN-W10)
- **What failed:** The first focused register-check invocation targeted node_modules\.bin\npm.cmd, which was absent, so PowerShell did not start the check.
- **Impact:** No repository command ran and no files changed in that attempt.
- **Agent-controlled cause:** Assumed npm was installed as a local workspace shim instead of checking the available command.
- **Correction / remaining risk:** Used the installed npm.cmd with the verified Node 22 directory first on this process PATH; the focused register check passed. Low.