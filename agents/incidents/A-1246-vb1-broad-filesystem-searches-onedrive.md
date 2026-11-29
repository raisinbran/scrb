### A-1246 — 2026-11-28 — Claude — V-b1: whole-drive file searches ran across OneDrive folders

- **Agent:** Claude (Sonnet 5.5, Windows desktop)
- **Status/attribution:** Provisional. My searches are confirmed; whether they caused the owner's unrequested OneDrive downloads is not established.
- **What happened:** To find AMI audio and Whisper tools I ran two name searches over whole drives (`/` to depth 4, then `/c /d /g` to depth 5) instead of looking in the repo's asset folders. These walked the owner's OneDrive account folders on C:. They only listed names and I know of no file reads. A separate whole-filesystem `find` (started 18:32 PT, a different search pattern, still running when checked) was not mine.
- **Impact:** Possible unrequested OneDrive activity reported by the owner; unquantified.
- **Correction:** No further broad searches; asset locations come from `scripts/dev-assets.sh`.
- **Preventive step:** Never search from a drive root; search only inside the repo, the asset folder named by the project scripts, or a path the owner gives.
