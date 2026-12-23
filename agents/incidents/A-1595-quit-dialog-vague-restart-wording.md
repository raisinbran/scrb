### A-1595 — 2026-12-23 — Claude — Quit dialog mockup understated that the final transcript restarts

- **Agent:** Claude (Opus 5.6, cloud container)
- **What failed:** The first quit dialog mockup said the final transcript "may start over" after a quit. The code always restarted it from zero, and also did so after every new recording. The mockup's import version also carried a needless line about the original file.
- **Impact:** The owner had to ask whether a quit really restarts the work, and a second mockup round was needed.
- **Correction / remaining risk:** The owner was told what the code does, and finished stages are now kept. The stage that is interrupted still starts over.
- **Evidence:** `FinalPassQueue` and `runFinalPass` before this change; project thread on 2026-12-23 PT.
