### A-343 — 2027-01-01 — Codex (GPT-6) / ChatGPT cloud — task-start usage observation missed
- **Agent:** Codex (GPT-6, ChatGPT cloud)
- **Status / attribution:** Confirmed agent error; no application defect.
- **What failed:** I began repository-rule reads and PR preparation before recording the task-start time, effort and quota readings required by the repository. The available tool context has no quota/status surface, and the task-start observation was not captured.
- **Impact:** Start time, effort and quota readings are unavailable, so the task has no reliable usage delta.
- **Correction / remaining risk:** Logged unavailable rather than reconstructing or inventing values; recorded the available end-time observation and zero retries. Low.