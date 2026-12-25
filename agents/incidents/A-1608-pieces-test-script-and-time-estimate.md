### A-1608 — 2026-12-24 — Claude — Test script failed once and the owner got a short time estimate

- **Agent:** Claude (Sonnet, cloud container)
- **What failed:** The throwaway comparison script did not run on its first launch (top-level await in a `.ts` file). The owner was told the test would take about 2 hours; it took over 4, and the first background run reached its 2-hour limit and lost the partial run in progress.
- **Impact:** One immediate relaunch and part of one transcription repeated. A later cloud restart, not caused by the agent, also stopped a run.
- **Correction / remaining risk:** Renamed the script, made finished files reusable and gave updated estimates. Estimates from a 5-minute sample can be far too low on a shared machine.
