### A-1361 — 2026-12-03 — Codex — Brief 13 inspection errors

- **Agent:** Codex (GPT-6, Codex desktop; effort unavailable — per-turn metadata not exposed)
- **What failed:** Two running-summary updates used a single heading although the tool requires two, and one read command guessed a non-existent usage-row path. The calls returned validation and file-not-found errors.
- **Evidence:** Tool responses reported the heading validation error; the shell reported `agents/usage-log/2026-12-01-codex-voice-profiles-default-on.md` missing.
- **Correction / remaining risk:** Reissued the summary update with two headings and read the usage-log header instead. No repository or PR content was changed by the failed calls. Low.
