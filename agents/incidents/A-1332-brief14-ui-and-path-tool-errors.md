### A-1332 — 2026-12-02 — Codex — Brief 14 UI and path tool errors

- **Agent:** Codex (GPT-6, Mac Codex desktop; effort unavailable from per-turn metadata).
- **Status/attribution:** Confirmed minor tool and navigation errors; no source-code change.
- **What failed:** During the follow-up I (1) bound to the mounted app through CUA while another Scribe instance was open and the call timed out; (2) passed a numeric value to the CUA string `setValue` API; (3) clicked an Import control after asynchronous UI content changed, but no file dialog opened and no file was imported; (4) looked for the report in the main checkout instead of its temp worktree; (5) searched two nonexistent source paths; and (6) consulted `agents/agent_task_allocation.md` only after the initial planning and UI attempt.
- **Impact:** Several unnecessary UI/tool calls and delay. The only resulting capture is described in A-1331; no owner recording row was opened, no source file was imported, and no task evidence was deleted.
- **Correction / remaining risk:** Used `open -n` on the exact mounted app with an explicit temp profile, verified process arguments, supplied the CUA value as a string, used the correct worktree paths, and consulted task allocation before the next test decision. Low.
