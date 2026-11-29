### A-1245 — 2026-11-28 — Claude — V-b1: untracked build output left in the shared checkout, no wrap-up check

- **Agent:** Claude (Sonnet 5.5, Windows desktop)
- **Status/attribution:** Confirmed self-induced; owner-reported.
- **What happened:** I built the helper and fetched its sources inside the repository folder, relying on a `.gitignore` that exists only on the PR branch. Another session then switched that folder to `main`, where the files were untracked, so git showed about 1,550 changes. I did not check the folder or the branch state when I finished, and the owner found it.
- **Impact:** Owner time spent on an alarming status; I deleted the roughly 285 MB of regenerable build output, including the helper binary, so the real-helper tests skip on that checkout until it is rebuilt. No tracked file or pushed work was lost. PR CI is green.
- **Correction:** Output deleted after confirming the pushed branch holds the sources; this entry added.
- **Preventive step:** Build into the OS temp directory or a path outside the repository, and run `git status` on the shared folder before reporting a task done.
