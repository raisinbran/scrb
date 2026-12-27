### A-1616 — 2026-12-26 — Claude — Speaker labelling test offered for a cloud session that could not download its recordings

- **Agent:** Claude (model unavailable: this session may not name it in files; cloud session)
- **What failed:** The plan and a message to the owner said the test could run in the cloud. The session's network rules block both sites that host the AMI recordings, which was only checked after the owner had said yes. Later, the test printed 12 scores in one step, and GitHub keeps 10 notices a step, so 8 scores had to be repeated by a second run.
- **Impact:** One extra question to the owner and about 5 minutes of delay, then one extra run of under a minute. No score was lost or changed.
- **Correction / remaining risk:** The test ran on GitHub's hosted machines with the owner's approval. Check that a session can reach the data before offering a test in it.
- **Evidence:** `docs/plans/speaker-labelling-saved-partway-20261226.md`, section 5; runs 52049251091 and 52056596932.
