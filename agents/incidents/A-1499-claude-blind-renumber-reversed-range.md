### A-1499 — 2026-12-04 — Claude — Blind incident renumbering produced a reversed range

- **Agent:** Claude Code (Sonnet 5.5, Medium, cloud) on PR 644
- **Status:** Confirmed; caught by independent review at head 09dd733b and fixed at c354884a.
- **What failed:** A bulk sed that renumbered A-1325..A-1329 turned the usage-row range A-1329–A-1330 into A-1437–A-1330 without a check of range endpoints.
- **Impact:** One extra review round and CI cycle on PR 644.
- **Correction / remaining risk:** Replaced with explicit IDs and scanned the other renumbered rows. Low; ranges are now checked after any bulk renumber.
