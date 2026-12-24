### A-1596 — 2026-12-23 — Claude — Live layout change published without the smoke tests, which then failed on macOS

- **Agent:** Claude (Claude Opus 5.6, cloud session that wrote PR #780)
- **What failed:** The PR listed the unit, type and lint checks but did not say the Electron smoke tests had not been run. On macOS CI, `speakers-layout-and-chrome.spec.ts` then failed on the corner of the "Text styles" button (`cornerHitsButton` true).
- **Cause:** The change made the Live header about 2px shorter, which moved the button to another fraction of a pixel. The test probed half a pixel from the unrounded corner, so its answer depended on that fraction. In Chromium, 38 of 400 fractional positions gave the wrong answer for a button that was still rounded.
- **Correction / remaining risk:** The test now probes from the whole pixel: 0 of 400 positions wrong with the 6px radius, and 400 of 400 still caught with square corners. Not run on a Mac before the push; macOS CI decides. One macOS CI run was wasted.
