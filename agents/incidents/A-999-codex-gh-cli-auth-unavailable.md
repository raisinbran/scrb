### A-999 — 2026-11-30 — Codex — GitHub CLI was not authenticated

- **Agent:** Codex (model and effort unavailable, Windows desktop)
- **Status:** Confirmed minor read-only tool failure; no GitHub change resulted.
- **What failed:** I queried the draft PR with `gh pr view` and `gh pr checks` after opening it through the connected GitHub app. The CLI returned `To get started with GitHub CLI, please run: gh auth login` and required `GH_TOKEN`.
- **Impact:** No PR data was read through the CLI; the already-created draft PR was unaffected.
- **Correction / remaining risk:** Did not start a login flow or add credentials. Used the connected GitHub app to verify the PR. Low.
