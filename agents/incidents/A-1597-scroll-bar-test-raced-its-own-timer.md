### A-1597 — 2026-12-23 — Claude — Scroll bar smoke test raced a one-second timer

- **Agent:** Claude (Opus 5.6, cloud container)
- **What failed:** The scroll bar smoke test added in PR #772 pressed Page Down, waited for the scroll position to change, and only then looked for a mark that the app removes after one second. A slow machine can look too late.
- **Impact:** The macOS check failed on PR #781, which touches no UI files, and other open PRs were held up behind the same check.
- **Correction / remaining risk:** The page now watches for the mark from before the key press. A 1.5-second delay at that point makes the old test fail with the same error and the new one pass. The app itself still ignores a scroll that starts more than 0.7 seconds after its key, so a stall that long could still fail the test.
- **Evidence:** macOS job 158912026577 on PR #781.
