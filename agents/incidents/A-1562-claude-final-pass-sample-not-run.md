### A-1562 — 2026-12-08 — Claude — Test harness error: final-pass temperature samples did not run

- **Agent:** Claude (Sonnet 5.5, Regiurn PC over Remote Control)
- **What failed:** The test script joined audio with `ffmpeg -safe`, an option Scribe's trimmed ffmpeg does not have. No joined file was made and both final-pass samples exited at once. The script reported success.
- **Impact:** The owner, who had approved administrator prompts for this test, got only the live-recording part and had to approve and wait for a rerun.
- **Root cause and correction:** The input step was not tried before the run, and the script did not check that the engine kept running. The rerun passed the audio files to the engine directly and checked that it kept running; both samples then completed.
- **Remaining risk:** None known.
