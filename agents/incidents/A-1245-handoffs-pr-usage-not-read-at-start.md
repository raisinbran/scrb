### A-1245 — 2026-11-28 — Claude — Usage meter not read at task start (third repeat), and incident not filed at the time

- **Agent:** Claude (Sonnet 5.5, Mac desktop app)
- **Attribution:** Confirmed self-induced: the start-of-task get_usage reading required by AGENTS.md was skipped again on the handoff-docs PR; the incident was also left unfiled in the same turn until the owner asked.
- **Evidence:** The usage row for this PR carries "unavailable" start values although get_usage worked; A-1243 and A-1244 record the same cause on the two previous tasks.
- **Impact:** No start percentages for this task; owner-visible accounting incomplete a third time; the owner had to ask whether the behaviour would change.
- **Correction:** From now on the planner reads get_usage as the first call of every new task, before other tools, and keeps the figures for the row. Saved as a memory rule.
- **Remaining risk:** Start values for this task cannot be recovered. Compliance depends on the habit holding; the owner can check the next usage rows.
