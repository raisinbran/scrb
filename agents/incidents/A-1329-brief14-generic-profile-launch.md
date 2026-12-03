### A-1329 — 2026-12-02 — Codex — Brief 14 generic Scribe profile launch

- **Agent:** Codex (GPT-6, Mac Codex desktop; effort unavailable from per-turn metadata).
- **Status/attribution:** Confirmed profile-isolation mistake; provenance of the displayed recordings list is uncertain.
- **What failed:** I used `cua.getApp("Scribe")` rather than launching the mounted echo bundle with an explicit temp `--user-data-dir`. The app opened through `/Applications/Scribe.app` without isolated-profile arguments and displayed a recordings list. I did not open any row or transcript, play or export audio, or change a permission.
- **Impact:** Recording-list metadata was visible in the UI and tool output. Its provenance could not be established at the time; a later exact-path launch confirmed the temp library itself had zero meetings and the UI contains seeded mock fixtures. No recording audio or transcript was accessed.
- **Correction / remaining risk:** Quit the generic launch immediately. Later launches used the mounted 0.3.0 echo bundle with `/private/tmp/scrb-echo-real-20261203/profile`, and the process arguments were verified. Treat the initial list provenance as unconfirmed; no content was copied into Git or the report. Low, with the profile-boundary error recorded.
