### A-1604 — 2026-12-24 — Codex — case-sensitive scan missed historical path references

- **Agent:** Codex (model and effort unavailable, Windows desktop)
- **What failed:** The initial repository sweep and prevention check searched file contents for only the uppercase spelling. They missed four lowercase tracked usage-log path components.
- **Impact:** Independent review rejected PR #789 at head `252c3607b6cc1a6b594b7e9190e689759bddd27e`; the four paths remained visible on GitHub. No merge occurred.
- **Correction / remaining risk:** Rename all four paths and make the guard scan tracked path names and file contents case-insensitively. Focused checks pass; exact-head full CI remains pending.
