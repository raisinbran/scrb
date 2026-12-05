### A-1310 — 2026-11-17 — Codex / BCHEN-W10 — UI click attempted before Scribe was foreground

- **Agent:** Codex (BCHEN-W10)
- **What failed:** Two accessibility click attempts returned coordinate input geometry is unavailable while Scribe was behind the Codex window.
- **Impact:** No app action occurred in those attempts; no recording or data changed.
- **Agent-controlled cause:** Did not raise the Scribe window before using an accessibility click.
- **Correction / remaining risk:** Raised the window, used a fresh screenshot and a coordinate click; verified the reopened recordings list. Low.