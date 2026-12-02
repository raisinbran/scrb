### A-1337 — 2026-12-02 — Codex — AMI word loader exposed the wrong field name

- **Agent:** Codex (model and effort unavailable from session metadata; Windows Codex Desktop)
- **What failed:** The first post-fix AMI fixture probe accessed `wordKeys`, but the internal loader returns that array as `keys`.
- **Impact:** The count-only probe stopped before producing any counts; no model run used it.
- **Correction / remaining risk:** The exported wrapper now maps `keys` to `wordKeys`; the probe is being repeated. Low.
