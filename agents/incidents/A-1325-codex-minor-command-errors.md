### A-1325 — 2026-12-02 — Codex — minor task command errors and oversized search output

- **Agent:** Codex (model unavailable, Codex Desktop / Windows)
- **What failed:** A search command passed a null `$env:HOME` value to `Join-Path`; an early user-input tool call used unsupported argument names; a broad repository search included a preserved release directory and returned excessive unrelated output; one `rg` probe named a nonexistent `index.ts`; and a Node runtime-path probe produced no output and was interrupted.
- **Impact:** No repository files were changed by these attempts; they added avoidable diagnostic noise and time.
- **Source evidence:** PowerShell reported that `Join-Path` could not bind the null path; the input tool rejected its schema; the search output was truncated at more than 50,000 tokens; `rg` reported the missing path; and the Node probe remained active until interrupted.
- **Correction / remaining risk:** Used explicit known paths, corrected the input schema, narrowed subsequent searches, and found the pinned Node runtime through the npm cache. Low.
