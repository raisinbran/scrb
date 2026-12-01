### A-1336 — 2026-12-01 — Codex — Usage row reported the wrong model and effort

- **Agent:** Codex (Luna, High, Windows desktop)
- **Status:** Confirmed reporting error; corrected in the task's usage row.
- **What failed:** I reported the generic GPT-6 system description as the actual model and marked effort unavailable, although the session UI showed Luna, High. I should have used the session's model and effort indicator instead of treating the generic prompt as runtime metadata.
- **Impact:** The published usage row was inaccurate until this correction.
- **Correction / remaining risk:** Updated the row to Luna / High based on the owner's session-UI observation. The start timestamp remains unavailable because I failed to read the clock at task start; that separate omission is logged in A-1321. Low.
