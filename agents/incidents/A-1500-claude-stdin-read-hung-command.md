### A-1500 — 2026-12-04 — Claude — Stray stdin read hung a shell command

- **Agent:** Claude Code (Sonnet 5.5, Medium, cloud) on PR 636
- **Status:** Confirmed; the command was stopped and re-run.
- **What failed:** A leftover `cat >> /dev/null` in a compound command waited on stdin, so the edit script after it never ran.
- **Impact:** About two minutes of wasted wall-clock time, no data change.
- **Correction / remaining risk:** Removed the stray command and re-ran the edits. None.
