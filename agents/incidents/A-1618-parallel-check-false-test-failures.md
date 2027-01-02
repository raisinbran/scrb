### A-1618 — 2026-12-28 — Claude Code / cloud session — two live-audio tests failed because the checks ran on top of each other

- **Agent:** Claude (model not named in files by session rule, cloud container)
- **Status / attribution:** Confirmed agent error; no application defect.
- **What failed:** For a documents-only change, the test suite was split into two halves and run at the same time as the type check and lint on a 4-core container. Two tests in `packages/transcription/test/live-audio-worker.test.ts` failed: one waited too long for a child process, and one had its compile step stopped.
- **Evidence:** The same file passed 3 of 3 runs alone, and the failed half passed when run by itself.
- **Impact:** One extra run of half the suite. No code or test was changed.
- **Correction / remaining risk:** Run one full test process at a time on small containers. These two tests depend on timing and can fail again on an overloaded computer.
