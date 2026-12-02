### A-1333 — 2026-12-02 — Codex — fetch blocked by read-only shared Git metadata

- **Agent:** Codex (model and effort unavailable from session metadata; Windows Codex Desktop)
- **What failed:** `git fetch origin main` in the shared checkout could not write `.git/FETCH_HEAD`; the shared `.git` path is read-only under the workspace permission profile.
- **Impact:** The shared checkout refs were not refreshed. No tracked files or refs changed.
- **Correction / remaining risk:** Created a fresh temporary clone directly from GitHub `main` and verified its starting commit. The shared checkout remains untouched. Low.
