### A-1256 — 2026-11-30 — Claude — Verifier test counted the first chunk's start as an unmarked gap

- **Agent:** Claude (cloud thread)
- **Status/attribution:** Confirmed self-induced.
- **What happened:** In the new test for a marked 10.64 ms skip I started the first chunk at 1 s, so the verifier correctly counted the time before it as an unmarked gap and the test failed.
- **Impact:** One extra test run (under a second). No production code was wrong.
- **Correction:** Test chunk now starts at 0.
- **Preventive step:** Start synthetic timelines at 0 unless a late start is the case under test.
