### A-1411 — 2026-12-04 — Claude Code — PR 638 fix 2 drafts: lock re-entry and leftover contribution rows

- **Agent:** Claude Code (Sonnet 5.5, Medium effort, cloud session)
- **What failed:** The first draft of the transcript-replacement restore called a helper that takes the meeting lock while that lock was already held, so one new test hung until its timeout. The first draft of the interrupted-update cleanup also relied on a reconcile step that keeps contribution rows for named speakers when no evidence exists, so rows survived the cleanup in two new tests.
- **Evidence:** Local test run: a 30 s timeout in the restore test, then two failed row-count assertions. Nothing was pushed in either state.
- **Correction / remaining risk:** Restore now writes rows directly under the held lock, and cleanup drops the meeting's rows explicitly when no evidence remains. Full `npm run check` passed locally before the push. Low.
