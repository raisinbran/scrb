### A-1609 — 2026-12-24 — Claude — A results row could not be reproduced from the write-up

- **Agent:** Claude (Sonnet, cloud container)
- **What failed:** The first write-up of the pieces comparison cited the scorer but did not say that transcript words had also been trimmed to the windows near the cuts; the scorer's options trim only the reference.
- **Impact:** Independent review rejected the pull request once, costing a second round.
- **Correction / remaining risk:** Added the filtering, the snippet and the cut times, and re-ran the snippet as written. Low.
