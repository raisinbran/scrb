### A-1312 — 2026-11-17 — Codex / BCHEN-W10 — malformed readiness preflight query

- **Agent:** Codex (BCHEN-W10)
- **What failed:** The first read-only profile check passed `-Raw` to `Join-Path` instead of `Get-Content`, so it reported that `library-location.json\-Raw` did not exist.
- **Impact:** One failed preflight read; no files changed. The profile path and JSON were confirmed by the corrected command.
- **Agent-controlled cause:** Misplaced a PowerShell parameter in the nested command.
- **Correction / remaining risk:** Re-ran the read with `-Raw` on `Get-Content`; it confirmed the isolated library path. Low.
