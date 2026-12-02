### A-1348 — 2026-12-02 — Codex — pull request attachment used unavailable tool alias

- **Agent:** Codex (model and effort unavailable from session metadata; Windows Codex Desktop)
- **What failed:** I first called the `codex_app__create_attachment` alias through the generic tool namespace, which had no handler in this session.
- **Impact:** The first attachment call failed; no pull request state changed.
- **Correction / remaining risk:** Attached the draft using the registered `mcp__codex_app__create_attachment` tool. Low.
