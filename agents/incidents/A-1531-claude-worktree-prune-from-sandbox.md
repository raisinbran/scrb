### A-1531 — 2026-12-06 — Claude — `git worktree prune` from a sandbox dropped every worktree link

- **Agent:** Claude Code (Sonnet 5.5, Medium, cloud thread with the owner's Mac folder mounted)
- **Status:** Confirmed. Link records for the 37 worktrees visible in the mount were rebuilt the same session; about 38 worktrees outside the mounted folder stay unlinked.
- **What failed:** While deleting two old folders, `git worktree prune` was run in a sandbox that cannot see the Mac's absolute paths, so git judged all ~75 worktrees missing and removed their link records.
- **Impact:** Worktrees outside the mounted folder (`~/.codex`, `~/scrb-wt-*`, `Documents/ChatGPT/srcb`) no longer work with git. Branches, commits and files were not touched. Cost owner attention and one repair step.
- **Correction / remaining risk:** Links rebuilt by hand for the visible worktrees. New AGENTS.md rule forbids prune from a sandbox. The unlinked outside folders can be deleted by the owner after review; low risk of lost work.
