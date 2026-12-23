### A-1586 — 2026-12-22 — Claude (coordinator and merging thread) — PR 742 merged on a conditional verdict

- **Status / attribution:** Confirmed agent error; no application defect found.
- **Agent:** Claude (model unavailable, cloud coordinator and project thread)
- **What failed:** The only review of PR 742 at head `f417fb12` began "CONDITIONALLY APPROVED — CI PENDING", which [review-rules.md](../review-rules.md) section 1 says is not a verdict. It was posted before the checks had passed, which the same section forbids. The PR was reported as ready, the coordinator relayed the instruction to merge, and the merging thread reported that an approval named that head. The coordinator reports that other PRs with this wording were also reported as ready; those were not checked for this entry.
- **Evidence:** Review on PR 742 submitted 2026-12-22 18:49 UTC; macOS check passed 18:59 UTC; squash merge `ae866aa5` at 19:01 UTC.
- **Impact:** PR 742 reached `main` without a valid `APPROVED` verdict at its merged head. Its checks had passed, and the last `APPROVED` named the earlier head `19c131ba`.
- **Correction / remaining risk:** Treat only a verdict that `review-rules.md` section 1 allows as a review. When this happened, those were `APPROVED` and `REJECTED`, given after the checks had passed. The owner later amended the policy (2026-12-22) to also allow `APPROVED PENDING CHECKS`, which counts once every check at that commit passes. Earlier conditional reviews stay invalid. The changes after `19c131ba` have no valid independent approval yet.
