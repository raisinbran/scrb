### A-1613 — 2026-12-26 — Claude — The app test reported a final transcript as unfinished when it was ready

- **Agent:** Claude (claude-sonnet-5-6 as configured, BCH-W10 session) ran the test; `scripts/long-run/app-run.mjs` was written by an earlier agent session.
- **What failed:** The program ignores errors from its status question and keeps the last status. The app saved the meeting as ready at 00:34 PT, but the report says it was still running after 1526.5 minutes and ends RESULT: FAIL.
- **Impact:** A false FAIL line in the committed report. The test app and the wait for it stayed open until the time limit, and the result was reported about 12 hours late.
- **Correction / remaining risk:** The gate doc explains the line and gives the app's own status. The program is unchanged: it should record a failed status question and reconnect. The cause of the lost answers (likely the sleep at 17:54) is not proven.
- **Evidence:** `docs/gates/gate-8/win-8h-app-051-20261225-REPORT.txt`; `meeting.json` and the app log kept on the PC.
