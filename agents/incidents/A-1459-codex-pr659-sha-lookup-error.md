### A-1459 — 2026-12-04 — Codex — PR 659 exact-head lookup error

- **Agent:** Codex (model/effort unavailable from exposed session metadata, Codex Desktop on Mac)
- **Status / attribution:** One incorrect commit SHA was queried during exact-head CI polling; no repository content was changed by the lookup.
- **What failed:** I sent a shortened, incorrectly guessed SHA to GitHub's commit check-runs endpoint. GitHub returned HTTP 422 (no commit found).
- **Impact:** One failed read and a short delay before polling the correct commit.
- **Correction / remaining risk:** I read the full SHA directly from the local commit and queried that exact SHA. GitHub returned all four check runs; no remaining effect is known.
