### A-1483 — 2026-12-04 — Open-PR incident-ID scan exceeded connector call limit

- **Agent:** ChatGPT (GPT-6.2, Chat cloud; effort unavailable)
- **What failed:** One attempt to retrieve all open PR file inventories in a single tool batch exceeded the connector call limit.
- **Impact:** The initial scan returned no results; no repository writes occurred.
- **Correction / remaining risk:** Split reads into bounded batches and checked every other open PR's changed incident filenames plus current main. The highest observed open-PR incident number was A-1481. Low; concurrent branches can reserve new IDs after the scan.
