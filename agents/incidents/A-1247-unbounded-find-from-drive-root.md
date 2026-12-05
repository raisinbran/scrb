### A-1247 — 2026-11-27 — Claude — Whole-drive `find` with no depth limit, left running in the background

- **Agent:** Claude (Sonnet 5.5, Regiurn PC desktop app)
- **Attribution:** Provisional self-induced contribution to issue #561. In the N2 scorer-validation session I ran a `find` from the drive root with two filename patterns and no depth limit, looking for a saved run result. It hit the tool timeout and moved to the background. The session later ended and the task was marked stopped, but I never confirmed the process had exited. Two depth-limited `find` calls (depth 5 and 6) over the user profile, which may include OneDrive folders, were also run in the same session. These match the shape of the stray search described in #561; the start time of my command was not recorded, so the match is not confirmed.
- **Evidence:** The command, its background task id and the session transcript. No process listing was taken. Whether file-name listing causes OneDrive hydration is not established.
- **Impact:** Possibly a long-running orphaned search and unrequested OneDrive downloads on a nearly full system drive.
- **Correction:** Searches go only inside the repo, `D:\scrb-dev-assets`, or a path the owner gives. After any search moved to the background, confirm the process is gone before ending the session.
- **Remaining risk:** Cause of the downloads remains unknown; related to A-1246.
