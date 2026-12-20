### A-1573 — 2026-12-08 — Claude — Memory samplers from the 14B and 27B runs left running for hours

- **Agent:** Claude Code (Sonnet 5.5, Medium, Regiurn); attribution provisional, inferred from process start times and CSV rows
- **Status:** Fixed; both samplers exited 16:54 PT.
- **What failed:** Two samplers started at 12:37 and 14:41 PT looped forever and were still running until 16:54 PT, including during the temperature tests, and kept adding rows to mem-14b.csv and mem-27b.csv.
- **Impact:** Extra load every few seconds, size not measured. Their guard stopped the first Gemma load at under 700 MiB free (a correct stop on memory grounds).
- **Root cause:** The samplers had no stop condition and cleanup did not stop them.
- **Correction:** The bake-off sampler ends on a stop file. Cut the two CSVs at each run's end before recomputing peaks.
- **Remaining risk:** The old sample.ps1 in eval-agenda\regiurn-20261207 still has no stop condition.
