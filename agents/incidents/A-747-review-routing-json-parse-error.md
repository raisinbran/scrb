### A-747 — 2026-11-17 — Codex Desktop / BCHEN-W10 — assumed connector response shape caused JSON parsing failure

- **What failed:** I called `JSON.parse` on an absent `structuredContent.content` field while inspecting GitHub review routing. The connector returned an error object rather than the expected response shape.
- **Agent-controlled cause:** I did not validate the tool result before parsing it.
- **Impact:** The lookup failed; no repository state changed.
- **Correction / remaining risk:** Inspected the connector's returned error safely and used only validated response fields. Low.
