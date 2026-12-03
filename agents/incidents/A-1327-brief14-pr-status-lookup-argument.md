### A-1327 — 2026-12-02 — Codex — Brief 14 PR status lookup argument

- **Agent:** Codex (GPT-6, Mac Codex desktop; effort unavailable from per-turn metadata).
- **Status/attribution:** Confirmed tool-call error; no repository or PR mutation.
- **What failed:** I called the GitHub PR metadata connector with `pull_number`; its schema requires `pr_number`, and the read-only lookup returned a validation error.
- **Impact:** One unnecessary failed metadata lookup.
- **Correction / remaining risk:** Repeated the read with `pr_number: 655`; it confirmed PR #655 is open, draft, and at head `49324ec1103fb5eb64846c229413cb2bc776935e`. Low.
