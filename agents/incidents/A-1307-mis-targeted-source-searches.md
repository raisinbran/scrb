### A-1307 — 2026-11-17 — Codex / BCHEN-W10 — mis-targeted source searches

- **Agent:** Codex (BCHEN-W10)
- **What failed:** Two read-only source searches used paths not present in this checkout (apps/desktop/src/main/index.ts and apps/desktop/src/main/recording-storage.ts); one PowerShell wildcard form was also rejected by ripgrep.
- **Impact:** Those searches yielded no findings and added diagnostic delay. No files changed.
- **Agent-controlled cause:** Assumed source filenames and shell wildcard behavior without checking the directory.
- **Correction / remaining risk:** Searched the actual backend.ts, meetings.ts, hybrid-backend.ts, and storage source paths. Low.