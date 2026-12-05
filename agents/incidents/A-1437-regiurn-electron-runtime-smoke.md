### A-1437 — 2026-12-02 — Codex Desktop — Regiurn runtime smoke hit AppContainer path gate

- **Agent:** Unattributed (GPT-6 Luna, High effort, Windows Codex Desktop on Regiurn)
- **What failed:** Launching the packaged `Scribe.exe` from the restricted command token did not produce a window. Electron reported that its sandboxed process could not read the unpacked app directory because of an AppContainer access-control check. The same check occurred from a temporary copy and after a temporary ACL grant.
- **Evidence:** Smoke stderr under `%TEMP%\scrb-regiurn-smoke-*` and `%TEMP%\scrb-regiurn-runtime-05962b750141458c8874c7ce1f7f072a` records `install_dir_access.cc:52`. A retry from the authorized normal Windows process token opened a top-level window for 15 seconds; its executable SHA-256 was `94940179eddb28f81141badde524353870f9811c890c1ccdf5e0af26392862a1`.
- **Cause:** The restricted Codex launch token could not satisfy Electron's Windows AppContainer install-directory access check for this local unpacked build.
- **Impact:** Four restricted-token attempts could not confirm runtime startup; the authorized normal-token attempt passed. No installer was run and no owner profile, recordings, or transcripts were accessed.
- **Correction / remaining risk:** Reverted the temporary `ALL APPLICATION PACKAGES` ACL entries added during diagnosis and used the authorized normal Windows process token with an isolated temporary profile and library. No Electron sandbox option was changed. This confirms startup and window creation only; recording and echo-removal behavior were not exercised.
- **Attribution note:** Agent identity is omitted to comply with the repository's no-agent-names rule.
