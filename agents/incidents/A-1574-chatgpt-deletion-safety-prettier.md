### A-1574 — 2026-12-09 — Deletion-safety regression PR formatting failure

- **Agent:** ChatGPT (GPT-6.2, cloud chat)
- **What failed:** PR #718 at `2a9cc3b6` failed the changed-TypeScript Prettier check on both macOS and Windows in CI run 48376692818. Tests did not run.
- **Impact:** The owner had to request a CI correction; both platform jobs stopped before validation of the new deletion-safety tests.
- **Root cause and correction:** The cloud-authored test had one incorrectly wrapped assertion. Local formatter execution was unavailable, and the initial commit was submitted without verifying its formatting. Apply the exact formatter diff printed by CI and verify the resulting blob against the formatter's output hash before publication. No assertion or production logic changes.
- **Remaining risk:** Full hosted CI and independent review must still pass; deletion-safety coverage is not established by formatting alone.
