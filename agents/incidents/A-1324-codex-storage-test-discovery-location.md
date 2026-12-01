### A-1324 — 2026-12-01 — Codex — Storage test was placed outside its configured test root

- **Agent:** Codex (model and effort unavailable, Windows desktop)
- **Status:** Confirmed test-discovery setup error; no test body ran in the failed package command.
- **What failed:** I added the storage test beside source files, but `packages/storage/vitest.config.ts` includes only `test/**/*.test.ts`.
- **Impact:** The first package-specific run reported no test files. The desktop handler tests had passed separately.
- **Correction / remaining risk:** Move the test into the package's configured `test/` directory and fix its imports before rerunning. Low.
