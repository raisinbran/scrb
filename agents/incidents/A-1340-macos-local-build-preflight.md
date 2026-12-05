### A-1340 — 2026-12-02 — macOS local build preflight and FFmpeg recovery

- **Agent:** Codex (GPT-6.2 Sol, Mac desktop)
- **Status/attribution:** Confirmed setup errors plus host sandbox restrictions.
- **What happened:** A local clone selected the local `main`, so dependency setup and a check started before fetching the remote ref. The sandbox blocked process inspection/priority tests and a system query from native dependency configuration. The first FFmpeg recovery also reached a partially extracted source tree and failed with `./configure: No such file or directory`. A terminal status probe used an incorrect session ID.
- **Impact:** The first check is unusable as verification of the requested source. FFmpeg had to be built again from its verified archive.
- **Correction / remaining risk:** Fetched the remote commit, fast-forwarded the isolated branch, and repeated dependency setup against the 0.3.0 lockfile. Preserved the incomplete extraction outside the checkout and restarted the native build outside the restrictive sandbox. The clean-source check is accounted for separately.
