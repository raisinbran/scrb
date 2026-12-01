### A-1005 — 2026-11-30 — Codex — Verification command failed PowerShell parsing

- **Agent:** Codex (model and effort unavailable, Windows desktop)
- **Status:** Confirmed command-construction error; no scan or repository command ran.
- **What failed:** A PowerShell interpolated string used `$f:` without delimiting the variable name, so PowerShell rejected the command at parse time.
- **Impact:** The combined SID/path scan, register check, diff check, and status inspection did not run in that attempt.
- **Correction / remaining risk:** Delimit the variable as `${f}` and rerun the checks. Low.
