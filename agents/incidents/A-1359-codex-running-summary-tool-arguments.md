### A-1359 — 2026-12-01 — Codex — invalid running-summary tool arguments

- **Agent:** Codex (model unavailable, Windows Codex Desktop)
- **What failed:** On resuming Brief 4, I called the running-summary tool twice with an unsupported `summary` argument, then once with a single heading where the tool requires a pair of headings.
- **Impact:** Three calls returned validation errors; no repository state was changed by them.
- **Correction / remaining risk:** Read the tool schema and successfully updated the summary with the required heading pair. Low.
