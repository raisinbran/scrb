### A-1415 — 2026-12-04 — Codex — Test-runner setup corrections

- **Agent:** Codex (active-turn model and effort unavailable — metadata is not exposed to this session; Mac Codex Desktop)
- **Status / attribution:** Confirmed test-command setup errors; no product defect was indicated.
- **What failed:** The first focused command assumed `@scrb/app-core` had a `test` script. The root Vitest command then found no installed `vitest` binary.
- **Impact:** Two test invocations exited before running tests.
- **Correction / remaining risk:** Ran the focused files through the root Vitest script after installing locked development dependencies with lifecycle scripts disabled. No Scribe app or Electron binary was installed. Low.
