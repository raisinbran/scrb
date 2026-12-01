### A-1325 — 2026-12-01 — Codex — Nested non-existent destination test exposed validation order

- **Agent:** Codex (model and effort unavailable, Windows desktop)
- **Status:** Confirmed implementation defect found by the new test; fixed.
- **What failed:** Destination validation called `realpath` before checking containment, so a non-existent destination nested under the current library returned `ENOENT` instead of a safe destination refusal.
- **Impact:** One of six storage-helper tests failed; no source library data changed.
- **Correction / remaining risk:** Resolve a not-yet-created target through its nearest existing parent, reject linked ancestors, then perform containment checks. Low.
