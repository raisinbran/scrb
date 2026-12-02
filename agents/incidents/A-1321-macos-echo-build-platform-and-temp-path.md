### A-1321 — 2026-12-02 — macOS echo helper build flags and fixture paths

- **Agent:** Unattributed (tracked helper configuration and test path assumption; Codex ran the build and test).
- **Status/attribution:** Confirmed build portability and test-environment failures.
- **What happened:** The helper target passed `WEBRTC_WIN` to Apple Clang, which failed to find `winsock2.h`. Separately, the real-helper test compared a canonical scratch output path under `/private/var` to a fixture path created through the `/var` alias.
- **Impact:** The first helper compile and one otherwise functional real-helper integration assertion failed.
- **Correction / remaining risk:** Applied the pinned WebRTC Apple Silicon flags to the ignored Ninja file and rebuilt the target. Reran the failed test with a canonical temporary directory and the same signed helper; it passed. The build note records both steps. The tracked native configuration and test assertion still have their original platform assumptions.
