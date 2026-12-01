### A-1320 — 2026-12-01 — Codex — Two source-inspection command fragments failed

- **Agent:** Codex (model and effort unavailable, Windows desktop)
- **Status:** Confirmed command-construction errors; no repository files changed.
- **What failed:** A combined read command used a POSIX-style wildcard that PowerShell passed literally to `rg`, then a PowerShell extraction attempted to parse a match string as an integer line number.
- **Impact:** Those two read fragments did not return their intended excerpts; other reads in the commands were unaffected.
- **Correction / remaining risk:** Replaced the broad wildcard reads with targeted file ranges and exact search results. Low.
