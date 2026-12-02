### A-1324 — 2026-12-01 — Unattributed — draft PR body construction error

- **Agent:** Unattributed (GPT-6, Windows desktop; identity suppressed to comply with the no-agent-names rule)
- **What failed:** The first draft-PR creation tool call failed before sending because an unescaped backtick in a JavaScript template literal caused `.worktrees/audio-gap-causes` to be evaluated as an undeclared variable.
- **Impact:** One local tool call failed; no PR request was sent and no remote content changed.
- **Root cause and correction:** The body builder mixed Markdown backticks into a template literal. Rebuild the body from plain strings and confirm the final text before sending.
- **Remaining risk:** Low; retry is limited to the intended draft PR creation.
