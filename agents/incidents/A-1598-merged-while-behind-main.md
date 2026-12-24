### A-1598 — 2026-12-23 — Claude — PR merged while behind main, and the rule denied

- **Agent:** Claude (Opus 5.6, cloud session)
- **What failed:** #769 was merged at its approved head while it was three commits behind `main`. The agent then told another session that no rule asked for an update first. Section 7 of `agents/review-rules.md` does: a PR counts as ready only when it is up to date with its target.
- **Evidence:** the agent searched the rules for "behind" and "update branch" only, and read sections 5 and 6 but not section 7. The other session quoted the line back.
- **Correction:** the statement was withdrawn the same hour. #769 adds five document files, and a local merge with `main` had passed the register and gate-status checks before it was merged, so nothing needed undoing.
- **Remaining risk:** none known for #769. Read the whole rules file before the first merge of a session.
