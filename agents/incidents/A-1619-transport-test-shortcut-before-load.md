### A-1619 — 2026-12-28 — Claude Code / cloud session — new player button test pressed a shortcut before the page had loaded

- **Agent:** Claude (model not named in files by session rule, cloud container)
- **Status / attribution:** Confirmed agent error in a new test; no application defect.
- **What failed:** `transport-buttons.spec.ts` reloaded the page and pressed the developer menu's shortcut at once. On the Windows runner the app was not listening yet, so the menu never opened and the test timed out after 30 s (PR 816, head `81dc48e3`).
- **Evidence:** The job log stops at the menu's Start button. Pressing the shortcut before the page has loaded gives the same error on Linux.
- **Impact:** One failed Windows check and one more round of checks.
- **Correction / remaining risk:** The test waits for the Live heading, no longer uses the developer menu, and closes the shared-library notice if it shows. It passed 6 of 6 repeats on Linux and still fails on the old styles.
