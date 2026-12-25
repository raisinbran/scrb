### A-1611 — 2026-12-24 — Claude — Restarting an old main build cancelled the newest one

- **Agent:** Claude (Opus 5.6, cloud thread)
- **What failed:** While watching open PRs, the agent restarted the Mac jobs of main run 51736949470 (`6fa6b922`, after #798) without waiting for the check of the newest main run. #799 had merged 8 minutes earlier and run 51746350466 (`346cb63c`) was in progress. Both share one concurrency group, so the restart cancelled the newer run. The agent knew this rule and had written it down.
- **Impact:** The Mac test job of the newest main build was stopped part way and had to start again, using scarce Mac machine time. No code, PR or test result was changed.
- **Correction / remaining risk:** The agent cancelled its restart of the old run and restarted the newest run. Its restart helper for main now always looks up the newest run first. The helper is a scratch script outside the repository, so another agent can repeat the mistake by hand.
- **Evidence:** Runs 51736949470 (attempt 3) and 51746350466 (attempt 1), 2026-12-25 07:27 UTC.
