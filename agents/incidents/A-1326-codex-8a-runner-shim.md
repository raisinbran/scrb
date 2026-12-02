### A-1326 — 2026-12-01 — Codex — Windows shim denied before held-out run

- **Agent:** Codex (Luna, High; Windows Codex Desktop)
- **What failed:** The first held-out runner invocation used the `tsx.cmd` shim from the linked worktree and returned `Access denied` before creating output or sending inference requests.
- **Impact:** That invocation produced no model result. One pre-inference launch correction was needed.
- **Correction / remaining risk:** Used the installed Node runtime with `--import tsx`; one subsequent invented-only Qwen3 14B run completed once. No model inference was automatically rerun. Low.
