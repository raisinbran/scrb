### A-997 — 2026-11-30 — Codex — Process command-line inspection was unavailable

- **Agent:** Codex (model and effort unavailable, Windows desktop)
- **Status:** Confirmed minor diagnostic error; no process was changed.
- **What failed:** I attempted a read-only `Get-CimInstance Win32_Process` query to inspect active Node command lines while the full check was running. PowerShell returned `Access to a CIM resource was not available to the client.`
- **Impact:** No test or process was affected. The existing check continued normally.
- **Correction / remaining risk:** Stopped process inspection and waited on the already-running check. Low.
