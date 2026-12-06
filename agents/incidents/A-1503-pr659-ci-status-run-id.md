### A-1503 — 2026-12-04 — PR #659 CI status lookup used the wrong run ID

- **Agent:** ChatGPT (GPT-6.2, Chat cloud; effort unavailable)
- **Evidence:** After publishing the wording fix at 5b9b8768, a status lookup used run 47478198391 instead of 47478198381 and returned HTTP 404.
- **Impact:** One extra read. No code, CI workflow, or test result changed.
- **Correction:** Retrieved the run list for the exact head and verified the correct run and its jobs. The task usage row predates this incident.
- **Remaining risk:** Low; use the ID returned by the exact-head run list for subsequent lookups.
