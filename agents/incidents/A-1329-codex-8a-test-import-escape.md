### A-1329 — 2026-12-01 — Codex — literal newline escape entered the two-pass test import

- **Agent:** Codex (Luna, High; Windows Codex Desktop)
- **What failed:** While inserting the `candidateWindows` test import, I used a PowerShell single-quoted replacement string, which left the literal `` `r`n `` characters in the TypeScript file.
- **Impact:** The test file was temporarily invalid; no test was run against that intermediate state.
- **Correction / remaining risk:** Replaced the literal with an actual newline, formatted both changed files, then the focused two-pass tests passed 12/12. Low.
