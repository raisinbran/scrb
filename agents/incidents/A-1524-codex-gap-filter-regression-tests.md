### A-1524 — 2026-12-02 — Codex — first gap filter removed saved recovery spans

- **Agent:** Codex (GPT-6 Luna, High effort, Windows Codex Desktop)
- **Status / attribution:** Confirmed implementation and test-expectation errors; corrected.
- **What failed:** An initial filter discarded short timestamp gaps from sealed track data instead of only hiding possible meeting-silence gaps in the UI. A later UI test also expected a 9.999-second span to remain visible despite the new 10-second threshold.
- **Impact:** Focused recovery tests and the full suite reported failures; the saved data behavior contradicted the task requirement. The full suite also showed the expected meeting-timeline fixture failure while the filter was in the core read path.
- **Correction / remaining risk:** Filtering now happens only at the timeline display boundary; all spans remain saved, and actual capture discontinuities remain reportable. The focused recovery, meeting, recording, and gap-label suites passed except for that one expectation, which was corrected and its focused test then passed. Low.
- **Numbering history:** Originally A-1325 in PR #657; renumbered after merging main.
