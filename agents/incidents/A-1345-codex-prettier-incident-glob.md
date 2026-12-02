### A-1345 — 2026-12-02 — Codex — Prettier check included the entire incident history

- **Agent:** Codex (model and effort unavailable from session metadata; Windows Codex Desktop)
- **What failed:** I used `agents/incidents/*.md` in a focused formatting check, which expanded to the full historical folder; Prettier reported 677 existing files as unformatted.
- **Impact:** The broad check failed without changing any files and obscured the status of this task's incident files.
- **Correction / remaining risk:** Rerun Prettier against only the files added by this task. Low.
