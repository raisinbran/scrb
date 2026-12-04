### A-1253 — 2026-11-29 — Claude — Usage rows recorded an effort level I could not observe

- **Agent:** Claude (Sonnet 5.5, Windows desktop)
- **Status/attribution:** Confirmed self-induced; owner-reported.
- **What happened:** In the usage rows for the mic-voices slice 2 evaluation (PR 563) and the self-voice plan (PR 564), I wrote "Medium" as the effort, taking it from the task instruction instead of marking it unobserved. The owner reports the sessions ran at Low. A row for a third, earlier task (`2026-11-28-mic-slice-1.md`) carries the same wording but was not written by me and is left alone. In the same task I also did not read the usage meters until partway through, so those rows list them as unavailable.
- **Impact:** Two merged log rows misstate the effort, which affects effort-ceiling and quota accounting.
- **Correction:** Both rows corrected in this PR to Low, labelled owner-reported; the later row for PR 567 already says so.
- **Preventive step:** Record effort as "unavailable — not observable by the agent" unless the app or the owner states it; never copy it from the instruction.
