### A-1590 — 2026-12-22 — Claude — Approval screenshots left out the scroll bars

- **Agent:** Claude (Opus 5.6, cloud container)
- **What failed:** The Help page screenshots sent to the owner for approval came from a headless test browser that hides scroll bars by default. The app shows them, and their system look did not match the design.
- **Impact:** The owner could not judge the scroll bars and spent two extra questions on them.
- **Correction / remaining risk:** Later pictures were taken with scroll bars on (Playwright `ignoreDefaultArgs: ['--hide-scrollbars']`) or in Electron. Any screenshot script that launches plain headless Chromium still hides them unless it does the same.
- **Evidence:** PR #772 discussion on 2026-12-22 PT; before and after pictures given to the owner.
