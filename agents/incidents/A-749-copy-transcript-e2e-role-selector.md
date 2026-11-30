### A-749 — 2026-11-17 — Codex Desktop / BCHEN-W10 — new notice exposed a broad status-role selector in E2E

- **What failed:** PR #350's in-app notice added a second accessible `status` region, so the existing copy-transcript E2E assertion selected both the notice and the transcript-copy confirmation.
- **Agent-controlled cause:** I did not account for other status announcements when adding the notice and did not run the focused Electron E2E test before publication.
- **Impact:** Windows CI smoke failed at that assertion; the transcript copy behavior itself was not shown to be broken.
- **Correction / remaining risk:** Narrowed the E2E assertion to the exact “Transcript copied.” message. The separate tooltip E2E timeout is not yet explained and remains under investigation. Low.
