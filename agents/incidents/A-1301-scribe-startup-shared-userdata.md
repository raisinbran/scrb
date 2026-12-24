### A-1301 — 2026-11-16 — Codex — Scribe startup touched shared user data before isolation check

- **Agent:** Codex (BCH-W10)
- **Status / attribution:** Confirmed agent error; no application defect.
- **What failed:** I launched the development app before verifying that its pinned Electron `userData` directory was shared with the owner’s other Scribe installs and before arranging an isolated profile. The app pins data to `%APPDATA%\@scrb\desktop` unless `--user-data-dir` is supplied.
- **Impact:** App startup updated `Local State`, `Preferences`, and `DIPS` in the shared directory. I did not select the first-run location/privacy answer, change the microphone, start a recording, or read saved recording data. I cannot establish whether any prior setting values were affected; the files were left untouched after shutdown.
- **Correction / remaining risk:** Closed Scribe without proceeding and stopped the pilot. A future run must use a temporary `--user-data-dir` before startup, then verify the selected physical microphone without changing the owner’s shared profile. Medium until that isolation check is completed.
