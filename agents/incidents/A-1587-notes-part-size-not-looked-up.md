### A-1587 — 2026-12-22 — Claude — Part size for ChatGPT copies was guessed instead of looked up

- **Agent:** Claude (Opus 5.6, cloud session)
- **What failed:** The meeting notes plan and PRs 766 to 768 split a transcript every 6,000 words, marked unverified, without checking ChatGPT's published limits first.
- **Impact:** An 8-hour meeting needed 14 copies. The owner had to ask for a better way after the screen was built. Pastes that size are turned into attached files anyway.
- **Correction / remaining risk:** Limits looked up and sizes measured in `docs/research/chatgpt-file-limits-20261222.md`. The screen still has to change, and the file cut-off for the Business plan is unknown until the owner's test.
