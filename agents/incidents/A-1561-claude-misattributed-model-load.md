### A-1561 — 2026-12-08 — Claude — Reported another test's model load as Scribe's summary

- **Agent:** Claude (Sonnet 5.5, Regiurn PC over Remote Control)
- **What failed:** A llama-server seen at 10:28 PT was named as Scribe's summary model and the top stutter suspect. It belonged to the separate agenda-notes test.
- **Impact:** The owner was shown a wrong cause and three suggestions, two of them resting on it. It reached the project only as a correction.
- **Root cause and correction:** The process's parent and executable path were not recorded or checked before attributing it. A correction was sent to the project, and the installed app was then checked: it cannot run summaries.
- **Remaining risk:** None known once the correction is read.
