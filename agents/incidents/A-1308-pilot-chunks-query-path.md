### A-1308 — 2026-11-17 — Codex / BCHEN-W10 — pilot chunk metadata path omitted audio directory

- **Agent:** Codex (BCHEN-W10)
- **What failed:** A metadata-only Node query looked for microphone/chunks.json directly under the meeting folder and returned ENOENT.
- **Impact:** No evidence changed or was read by that failed query.
- **Agent-controlled cause:** Omitted the audio path component in the query.
- **Correction / remaining risk:** Re-ran against audio/microphone/chunks.json and audio/meeting/chunks.json; both returned track metadata. Low.