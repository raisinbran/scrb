### A-1352 — 2026-12-02 — Codex — issue search used an unsupported state filter

- **Agent:** Codex (GPT-6, Windows Codex Desktop; effort unavailable)
- **What failed:** I queried the GitHub issue search connector with `state: all`, which its schema rejected; the connector supports only open or closed filters.
- **Impact:** One read-only tool call failed. No issue or repository state changed.
- **Correction / remaining risk:** Repeated the duplicate search without a state filter, then created the authorized usage report issue. Low.
