### A-1606 — 2026-12-24 — Claude — Test speech played far too quietly in the app long runs

- **Agent:** Claude (Opus 5.6 in the cloud thread, with local sessions on the Mac and on Regiurn; the Regiurn session was configured for Sonnet 5.6)
- **What failed:** The brief asked for the public AMI speech to be scaled to a peak of about 0.1. Scaling by the loudest spike left normal speech near -50 dBFS. The recording checks do not look at speech level, so the first trials passed without showing that live transcription worked.
- **Impact:** One extra 90-second trial on Regiurn, where the level was corrected before the 8-hour run. The Mac's 8-hour run had already started with the quiet file, so it is weak evidence for live transcription in its first and last hours.
- **Correction / remaining risk:** On Regiurn the level was set from the 90th percentile of 100 ms windows, and the runner now logs how many live updates arrive. The Mac run was not repeated.
- **Evidence:** `docs/gates/gate-8-drift-diagnosis-and-rerun-20261125.md`, section 11.
