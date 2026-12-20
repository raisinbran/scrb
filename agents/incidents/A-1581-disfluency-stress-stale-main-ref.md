### A-1581 — 2026-12-19 — Claude — Guard stress test first read a stale local main

- **Agent:** Claude (Sonnet 5.5, Claude Code cloud session)
- **What failed:** The first run of the word-guard stress test imported the matcher from a local `origin/main` that was not yet fetched. It predated PR 740, so the guard counted 49,388 non-word tokens (contractions and acronyms included) instead of 11,654.
- **Impact:** None published. The older figure was caught while reading the top non-word types, before any result was reported, and the run was repeated against the fetched main.
- **Root cause and correction:** `git fetch` was not run before `git show origin/main:...`. Fetched main, reran, and recorded the head commit (86adcbe) in the note.
- **Remaining risk:** Same slip is possible in any session that reads a remote ref without fetching first.
