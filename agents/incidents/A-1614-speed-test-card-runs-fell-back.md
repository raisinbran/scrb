### A-1614 — 2026-12-26 — Claude — Graphics-card speaker runs ran on the processor

- **Agent:** Claude (claude-sonnet-5-6 as configured, BCH-W10 session)
- **What failed:** The agent queued four speaker-labelling runs, two of them "on the card", without first checking that the card provider loaded. It had not. The tool warns and carries on, so both ran on the processor. A related shortcut, the llama.cpp Vulkan library in whisper.cpp, was also queued after checking only that it listed the devices; every run crashed.
- **Impact:** About 25 minutes of test time. No result was reported from those runs.
- **Correction / remaining risk:** The log was read for the fallback warning before the repeat run. The scripts are outside the repository.
- **Evidence:** `sx-cuda-17m.err` and `runs-failed-dropin.jsonl` in `C:\Users\brand\scrb-speed-tests\results`.
