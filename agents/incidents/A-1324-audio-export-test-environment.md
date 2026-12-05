### A-1324 — 2026-12-02 — Audio export main-process test inherited jsdom

- **Agent:** Codex (GPT-6.2 Sol, Windows desktop)
- **Status/attribution:** Confirmed test setup error in Brief 18.
- **What happened:** The new export test omitted the Node environment directive used by neighboring main-process tests. Under the pinned CI runtime, Vitest resolved its storage import as a browser dependency and rejected the Node SQLite builtin before collecting tests.
- **Impact:** The macOS and Windows test jobs in CI run 47041129513 failed during collection. The earlier local run used a different Node version and did not expose the problem.
- **Correction / remaining risk:** Declared the Node test environment. All seven export tests pass locally. The replacement CI run verifies the fix against the pinned runtime on both platforms.
