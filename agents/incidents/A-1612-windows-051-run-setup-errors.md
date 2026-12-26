### A-1612 — 2026-12-25 — Claude — Setup errors around the Windows 0.5.1 8-hour run

- **Agent:** Claude (claude-sonnet-5-6 as configured, BCH-W10 session)
- **What failed:** (1) The first smoke test ran at 18% system volume without checking the recorded level; the speech was about 29 dB too quiet, the same kind of error as A-1606. (2) The volume and mute script used the wrong argument type, so the next trial failed at start. (3) The watcher for saved transcript stages stopped as soon as recording ended, because its end condition matched a line of the recording checks.
- **Impact:** About 35 minutes of machine time before the 8-hour run. The watcher was restarted about 10 minutes later; no stage file was saved in that time.
- **Correction / remaining risk:** Volume is set to 100% with the output muted and put back afterwards; the script and the watcher's end condition were fixed. These scripts are outside the repository.
- **Evidence:** `C:\\Users\\brand\\scrb-long-run\\gate8-app-win-20261225` (smoke900, trial150, watch.log).
