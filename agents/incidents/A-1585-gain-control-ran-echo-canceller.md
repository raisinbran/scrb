### A-1585 — 2026-12-21 — Claude — Gain control in the final pass also ran echo cancellation

- **Agent:** Claude (model unavailable, cloud sessions that wired and reviewed gain control)
- **What failed:** `helperArgs` always sent `--aec-tail-ms 600`, and the audio filter installed its long-tail echo canceller whenever the tail was over 52 ms, which makes WebRTC run it even with `--aec off`. The research harness sent no tail, so the confirmation runs measured a different setup from the app.
- **Impact:** On main from PR #757 (Windows) and #758 (macOS), a final pass with gain control on also removed mic audio matching the meeting track. On one Mac test with speech played through the speakers, the transcriber's word errors on the mic track went from 3 of 56 (no filter) to 46.
- **Correction / remaining risk:** The filter installs the canceller only with `--aec on`, and the app sends the tail only with echo cancellation. Any already built `scrb-apm-filter` should be rebuilt. Not rerun on Windows.
