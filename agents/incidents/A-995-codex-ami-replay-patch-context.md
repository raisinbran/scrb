### A-995 — 2026-11-30 — Codex — AMI replay metrics patch context did not match formatting

- **Agent:** Codex (model and effort unavailable, Windows desktop)
- **Status:** Confirmed minor editing error; no files changed by the failed patch.
- **What failed:** An `apply_patch` edit for the replay integrity metric did not match because Prettier had split the TypeScript type across lines. The patch tool returned `Failed to find expected lines`.
- **Impact:** No data or source changes; one short read was needed to locate the formatted lines.
- **Correction / remaining risk:** Re-read the narrow source context and applied the adjustment against the formatted code. Low.
