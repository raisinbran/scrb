### A-732 — 2026-11-17 — Codex / BCHEN-W10 — consolidation inventory command errors

- **What failed:** Four PowerShell inventory wrappers failed before completing their intended checks: two malformed compound status expressions, one worktree registration comparison that mishandled slash direction, and one malformed final summary expression.
- **Impact:** The first attempts yielded noisy or incomplete read-only diagnostics and avoidable retries. They made no filesystem, Git-reference, or application changes.
- **Agent-controlled cause:** I combined too many PowerShell checks into compact expressions and did not normalize Git's slash-separated worktree paths.
- **Correction / remaining risk:** Re-ran the needed checks as smaller commands, then verified the intended worktree path and preservation refs before removal. Low.
