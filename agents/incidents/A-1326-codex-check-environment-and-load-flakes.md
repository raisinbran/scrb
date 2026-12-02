### A-1326 — 2026-12-02 — Codex — required check exposed environment and parallel-load failures

- **Agent:** Codex (model unavailable, Codex Desktop / Windows)
- **What failed:** The first `npm run check` under Node 26 failed 15 tests because Node 26 rejects a Node 22-only flag, `RUNNER_TEMP` was unset for a hosted-runner guard test, and CRLF checkout bytes defeated a source-text assertion. After correcting those environment inputs, the full Node 22 run had two failures: one summary-download partial-file assertion and one live-audio queue-timing assertion.
- **Impact:** The full check remains red with two tests failing, although the changed packaging and setup tests pass.
- **Source evidence:** Initial run: 15 failed, 2,828 passed, 115 skipped. After environment correction, three affected test files passed 38/38; full run had 2 failed, 2,841 passed, 115 skipped; a focused rerun of the two remaining failures passed 2/2.
- **Correction / remaining risk:** Used the pinned Node 22.23.4 runtime, supplied a temporary runner directory, and restored the backend file after its test-only line-ending normalization. No unrelated test or production code was changed. The two full-suite failures appear load-sensitive based on focused passes, but the full check must be reported as failed. Medium.
