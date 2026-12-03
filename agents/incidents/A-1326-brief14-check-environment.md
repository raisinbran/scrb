### A-1326 — 2026-12-02 — Codex — Brief 14 check environment corrections

- **Agent:** Codex (GPT-6, Mac Codex desktop; effort unavailable from per-turn metadata).
- **Status/attribution:** Confirmed agent environment-selection errors; no product defect.
- **What failed:** The first sandboxed `npm run check` had six environment-sensitive failures: `spawn EPERM` for `ps`, denied background priority adjustment, and a temporary-path alias mismatch for the real helper. I retried elevated with `TMPDIR=/private/tmp`; those failures cleared, but a `b0-mac-swap` guard failed because both checkout and test temporary root were under `/private/tmp`.
- **Impact:** Two full-check attempts failed before the environment was isolated correctly, requiring one further full check.
- **Correction / remaining risk:** Used the canonical separate system temp root `/private/var/folders/wl/x72144yx7x9bgq3vy2008jjh0000gn/T`; `npm run check` then passed (217 test files passed, 1 skipped; 2,938 tests passed, 16 skipped). One existing lint warning remains in `apps/desktop/src/ui/screens/recordings/TranscriptTab.tsx:688`. Low.
