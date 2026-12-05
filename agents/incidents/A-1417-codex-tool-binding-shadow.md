### A-1417 — 2026-12-04 — Codex — GitHub lookup binding shadow

- **Agent:** Codex (active-turn model and effort unavailable — metadata is not exposed to this session; Mac Codex Desktop)
- **Status / attribution:** Confirmed scripting error; no GitHub write occurred.
- **What failed:** A local `tools` binding shadowed the tool namespace and triggered a temporal-dead-zone `ReferenceError` while preparing a parallel read.
- **Impact:** That lookup call failed before returning PR metadata.
- **Correction / remaining risk:** Renamed the local binding and fetched the PR metadata successfully. Low.
