### A-1589 — 2026-12-22 — Claude — Two speech decodes at once stalled a cloud measurement

- **Agent:** Claude (Opus, medium-or-lower effort, cloud session)
- **What failed:** While measuring the word-timing fix, two `whisper-cli` decodes were started together on a 4-core cloud machine, each with two threads. Neither had finished after more than 5 minutes; both were stopped. The first of them then finished alone, with four threads, in 29 seconds.
- **Impact:** About 8 minutes lost. No result from the stopped runs was used and no product code was affected.
- **Correction / remaining risk:** The remaining decodes ran one at a time with four threads.
