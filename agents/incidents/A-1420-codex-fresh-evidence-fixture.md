### A-1420 — 2026-12-04 — Codex — Fresh-evidence fixture correction

- **Agent:** Codex (active-turn model and effort unavailable — metadata is not exposed to this session; Mac Codex Desktop)
- **Status / attribution:** Confirmed test-fixture assumptions; no production defect was established by the initial assertion.
- **What failed:** The first changed-speaker test expected un-rekeyed IDs and supplied spans shorter than the transfer threshold, so it could not prove the intended speaker mapping.
- **Impact:** The initial regression test failed and did not provide the requested evidence.
- **Correction / remaining risk:** Reworked the invented fixture to use changed IDs, reordered speakers, sufficient overlapping spans, explicit profile links and assertions against the saved contribution rows. The focused suite passed. Low.
