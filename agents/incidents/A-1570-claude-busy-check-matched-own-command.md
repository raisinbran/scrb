### A-1570 — 2026-12-08 — Claude — Pre-run busy check matched its own command line

- **Agent:** Claude Code (Sonnet 5.5, Medium, Regiurn over Remote Control)
- **Status:** Confirmed, fixed.
- **What failed:** The check that Regiurn was idle searched running processes for a pattern that was also part of the checking PowerShell's own command line, so it reported a busy PC twice.
- **Impact:** Two aborted starts, under a minute lost. No model was loaded.
- **Root cause:** The first correction was a sed edit that did not match, and its output was not checked.
- **Correction:** The check now excludes its own process ID, applied with a file edit.
- **Remaining risk:** None for this script.
