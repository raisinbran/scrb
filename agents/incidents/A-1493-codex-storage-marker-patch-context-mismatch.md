### A-1493 — 2026-12-01 — Codex — Staging-marker patch used stale formatted context

- **Agent:** Codex (model and effort unavailable, Windows desktop)
- **Status:** Confirmed patch-context error; the attempted patch made no changes.
- **What failed:** I targeted an unformatted version of the staging cleanup block after Prettier had reflowed it.
- **Impact:** No repository content changed; one reread was needed before retrying.
- **Correction / remaining risk:** Re-read exact ranges and split the marker move into smaller patches. Low.
