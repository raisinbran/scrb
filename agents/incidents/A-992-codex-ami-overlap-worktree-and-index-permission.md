### A-992 — 2026-11-30 — Codex — AMI overlap replay stopped by Git ownership and index permissions

- **Agent:** Codex (model and effort unavailable, Windows desktop)
- **Status:** Confirmed agent error; task stopped before implementation.
- **What failed:** I ran Git inspection commands against an existing worktree owned by a different Windows SID. Git returned `fatal: detected dubious ownership in repository at 'C:/Users/brand/Documents/ChatGPT/srcb/ami-overlap-replay-20261130'` and identified the owner SID as `S-1-5-21-2751611528-2980323293-3874823940-1001` versus the current SID `S-1-5-21-2751611528-2980323293-3874823940-1014`. After stopping access there, creating a branch in the current checkout failed with `fatal: Unable to create 'C:/Users/brand/Documents/GitHub/scrb/.git/index.lock': Permission denied`.
- **Impact:** No branch, script, test, report, commit, or draft PR was created. The requested replay and export check remain undone.
- **Correction / remaining risk:** Stopped repository operations after the permission failure as required by the task brief. Did not change Git safe-directory settings or retry through another path. The original checkout remains on `codex/windows-source-switch` with its pre-existing untracked `scrb-sherpa.obj` untouched. Low.
