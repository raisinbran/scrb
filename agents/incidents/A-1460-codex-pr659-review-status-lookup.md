### A-1460 — 2026-12-04 — Codex — PR 659 review-status lookup error

- **Agent:** Codex (model/effort unavailable from exposed session metadata, Codex Desktop on Mac)
- **Status / attribution:** Three unnecessary GitHub reads failed; no repository content changed.
- **What failed:** (1) I chained a GitHub review-history lookup after local reads without requesting network access; the API returned a connection error. (2) I appended an Actions endpoint to the commit endpoint instead of using the actions/jobs endpoint; GitHub returned HTTP 422. (3) I requested failed-job logs before all workflow jobs were complete; GitHub replied that logs would be available after the run finished.
- **Impact:** Three failed reads; none affected the independent source review or exact-head CI results.
- **Correction / remaining risk:** I later fetched the failed macOS log after the workflow completed, identified the unrelated timeout, and used the single retry. The independent review and final CI results are recorded in the PR description. No remaining effect is known.
