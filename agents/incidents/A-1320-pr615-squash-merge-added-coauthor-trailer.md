### A-1320 — 2026-12-01 — Claude — squash merge of PR 615 carried a Co-authored-by trailer

- **Agent:** Claude (Sonnet 5.5, cloud session)
- **What failed:** PR 615 was squash-merged through the GitHub API with an exact-head sha. The resulting commit on main (e3b0048) ends with a `Co-authored-by: Claude` trailer, which the repository's no-attribution rule forbids. The branch commit itself had no trailer, and the squash merges of PRs 613 and 614 done the same way had none.
- **Evidence:** `gh api repos/raisinbran/scrb/commits/main` message for e3b0048, checked immediately after the merge.
- **Agent-controlled cause:** I did not set the squash commit message explicitly, so the merge used the default. I checked the message only after merging. The trailer's source is unconfirmed, probably the cloud tooling.
- **Impact:** One commit on main carries the forbidden trailer. Main's history cannot be rewritten from the cloud.
- **Correction / remaining risk:** Future merges pass an explicit `commit_title` and an empty `commit_message`, and the message is verified before the next merge. The owner can decide whether to leave the commit as is.
