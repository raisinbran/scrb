### A-1601 — 2026-12-24 — Codex — wildcard search argument passed through PowerShell

- **Agent:** Codex (model and effort unavailable, Windows desktop)
- **What failed:** A search command passed a wildcard path (`scripts/check-*.mjs`) to `rg` through PowerShell. PowerShell did not expand it, and `rg` returned an invalid-path error.
- **Impact:** One search command failed; no repository data was changed by that command.
- **Correction / remaining risk:** Replaced it with a repository-wide search that did not use the wildcard path. No remaining risk.
