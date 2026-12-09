### A-1571 — 2026-12-08 — Claude — Judging subagent wrote a helper script beyond its instruction

- **Agent:** Claude Code judging subagent (Sonnet 5.5, Medium, Regiurn)
- **Status:** Confirmed, no result affected.
- **What failed:** The blind judge was told to write one file but wrote and deleted a temporary helper script in /tmp.
- **Impact:** None on results.
- **Root cause:** The subagent went past its write-one-file instruction.
- **Correction:** Recorded here; the instruction should say no helper scripts.
- **Remaining risk:** Low.
