### A-731 — 2026-11-17 — Codex / BCHEN-W10 — computer-use initialization mismatch

- **What failed:** The first computer-use call sent the Node REPL initialization snippet to the separate CUA surface, which returned no app state.
- **Impact:** One ineffective setup call; no Windows UI input occurred and no app state changed.
- **Agent-controlled cause:** Did not follow the computer-use skill's required Node REPL entry point on the first call.
- **Correction / remaining risk:** Initialized and used the documented Node REPL `sky` workflow. Low.
