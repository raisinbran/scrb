### A-1416 — 2026-12-04 — Codex — Inspection commands omitted the worktree directory

- **Agent:** Codex (active-turn model and effort unavailable — metadata is not exposed to this session; Mac Codex Desktop)
- **Status / attribution:** Confirmed read-command errors; no files changed.
- **What failed:** Two inspection commands omitted the isolated worktree path and therefore could not find the requested package files from the default directory. Later, an Actions jobs lookup used a guessed workflow run ID and returned 404. Two patch attempts also used an incorrect incident filename or stale usage-row context and were rejected before making changes.
- **Impact:** The package reads returned path errors, the Actions lookup yielded no job evidence, and both patches stopped before changing repository files. No CI state or repository files were changed by these failed commands.
- **Correction / remaining risk:** Repeated the package reads with the explicit worktree path, read the exact Actions run ID from the final commit's check metadata, and applied the record updates after verifying the current file and row contents. Low.
