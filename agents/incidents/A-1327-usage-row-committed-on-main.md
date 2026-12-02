### A-1327 — 2026-12-02 — Codex Desktop — Usage correction committed on local main

- **Agent:** Unattributed (GPT-6 Luna, High effort, Windows Codex Desktop on Regiurn)
- **What failed:** While publishing the new usage correction row, I committed it on local `main` instead of `codex/build-030-windows-local`. The following push targeted the draft branch and reported everything up-to-date, so the correction row was not published by that push.
- **Evidence:** Commit `9710c3901e0ad946013cc4e5740415a45c238ab2` contained only `agents/usage-log/2026-12-02-session-model-correction.md`, was parented by `8a518c530d70ebb112e75d587c4ac30f053230ce`, and `git branch --show-current` reported `main`.
- **Cause:** I failed to verify the active branch immediately before committing after a new user turn.
- **Impact:** The usage row was briefly committed to the local `main` ref. No commit was pushed to `origin/main`.
- **Correction / remaining risk:** Cherry-picked only that usage-row commit onto the existing draft PR branch, added this incident record, and will restore local `main` to its verified pre-incident parent `8a518c53` after publishing the correction on the draft branch. The published PR branch will contain the corrected row and incident; no remote `main` history is changed.
- **Attribution note:** Agent identity is omitted to comply with the repository's no-agent-names rule.
