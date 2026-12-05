### A-1419 — 2026-12-04 — Codex — Settlement regression caught by tests

- **Agent:** Codex (active-turn model and effort unavailable — metadata is not exposed to this session; Mac Codex Desktop)
- **Status / attribution:** Confirmed implementation regression; corrected before publication.
- **What failed:** An initial no-evidence settlement removed contribution rows through `removeContribution`, which could delete a retained profile before fresh replacement evidence was installed.
- **Impact:** Focused recovery and final-pass tests failed and showed that valid named-profile links were lost.
- **Correction / remaining risk:** Changed settlement to clear meeting embeddings while retaining plain links and recomputing any remaining contributions. Focused tests and the final full check passed. Low.
