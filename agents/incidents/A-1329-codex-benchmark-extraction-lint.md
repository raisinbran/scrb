### A-1329 — 2026-12-02 — Codex — extraction script failed lint on Buffer globals

- **Agent:** Codex (Luna, High, Codex Desktop / Windows)
- **What failed:** The first full `npm run check` stopped at lint because the new AMI extraction script used `Buffer` without importing it.
- **Impact:** The required check did not proceed to tests on that run.
- **Source evidence:** ESLint reported `no-undef` for `Buffer` at lines 52 and 66 of `apps/desktop/assets/benchmark/extract.mjs`.
- **Correction / remaining risk:** Imported `Buffer` from `node:buffer`. The later full check passed lint but finished with 14 unrelated/environment-sensitive test failures; the extraction and packaging tests passed. Low.
