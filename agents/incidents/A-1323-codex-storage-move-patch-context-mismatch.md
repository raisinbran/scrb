### A-1323 — 2026-12-01 — Codex — A corrective patch used stale formatted context

- **Agent:** Codex (model and effort unavailable, Windows desktop)
- **Status:** Confirmed patch-context error; the patch made no changes.
- **What failed:** I targeted a pre-Prettier line layout when fixing the typecheck findings. The patch tool rejected it because formatting had already changed that context.
- **Impact:** No repository content changed in the rejected attempt; one targeted reread was needed.
- **Correction / remaining risk:** Read the exact formatted lines and applied a smaller matching patch. Low.
