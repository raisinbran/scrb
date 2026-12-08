### A-1541 — 2026-12-08 — Claude — Loaded a large local model while Scribe was in use, freezing the PC during a recording

- **Agent:** Claude Code (Sonnet 5.5, Medium, Regiurn over Remote Control)
- **Status:** Confirmed. The model server was stopped and nothing of the test is running. The effect on the recording is not verified: the recording was not opened.
- **What failed:** Two loads of a 15.8 GB model for the agenda-notes test collided with Scribe. At 09:34 PT the load started while Scribe's final pass was running; available RAM fell to 237 MiB before the guard stopped it. At 10:28 PT the load started while a Scribe recording had been running since 09:59; the guard stopped it after about 30 seconds.
- **Impact:** The owner reports the PC froze momentarily around 10:28, so that recording likely stalled. Its live text and audio around 10:28 may have a stall or gap. The 09:34 load may have slowed the final pass. No meeting of the test ran.
- **Root cause:** The pre-load checks were incomplete. Before the first load only the live speech process was looked at; before the second only the processing processes were. Neither check looked for the capture process that marks a recording.
- **Correction:** The guard now stops the model when a capture or processing process appears. The next load needs the same check right before it, and starts only after the owner says Regiurn is free.
- **Remaining risk:** The guard reacts only after a process appears, so a recording started mid-run can still stall briefly while the model unloads. Do not record on Regiurn during the run.
- **Later the same day (12:36 PT):** A first 14B load, started after the owner said Regiurn was free, took available RAM down to 161 MiB before the guard stopped it. The cause was memory-mapping, which keeps the whole model file in RAM even for the part on the GPU; the same had inflated the two earlier loads. `--load-mode none` fixed it. The owner was using the PC and may have seen a brief slowdown.
