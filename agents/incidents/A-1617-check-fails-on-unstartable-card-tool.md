### A-1617 — 2026-12-27 — Claude — Computer check failed outright when a graphics-card tool could not be started

- **Agent:** Claude (model not named in files by this session's rules; local session on BCH-W10)
- **What failed:** The graphics-card change (#812) added a card run to the computer check. On Windows, a program file that cannot be started makes `spawn` throw at once, and the check did not catch it, so the whole check ended with an error instead of using the processor. The change was tested with a damaged tool in the final transcript only, not in the computer check, and was reported as falling back.
- **Impact:** Found while checking the 0.6.0 build, after #812 was merged. A working graphics card is not affected. 0.6.0 was installed with the defect.
- **Correction / remaining risk:** `performance-timers.ts` now reports such a tool as a failed run, with a test. The fix reaches the owner's PC only with a later build.
- **Evidence:** A copy of the unpacked 0.6.0 app with both card tools cut short: the check returned an error; with card tools that start and fail, or are missing, it completed on the processor.
