# Windows mic echo: parked Regiurn test (slice 3 of the echo plan)

Status: **parked** until the owner has Regiurn access again. Plan: [windows-mic-echo-aec-detector-20261130.md](windows-mic-echo-aec-detector-20261130.md). The detector (#608) and the helper path in the packaged setup (#610) are merged and off by default; nothing is installed anywhere for this.

## Rules for the run

- Build locally on Regiurn through a device thread, with portable Node 22 at `C:\Users\brand\tools\node22` on `PATH`. Never use a hosted or public workflow.
- No installs on Regiurn or the Mac until the owner says. Use an unpacked build under the repo (`apps\desktop\release\win-unpacked`), not an installer.
- Test audio is AMI or invented sentences only. No test over 20 minutes without the owner's approval.

## Steps

1. In `C:\Users\brand\Documents\GitHub\scrb`: `git pull` on main.
2. Build the helper: `native\apm-filter\build.cmd` (needs the Visual C++ Build Tools at `C:\BuildTools`, or `SCRB_VCVARS64` set, and Python with meson). Result: `native\apm-filter\build\scrb-apm-filter.exe`.
3. Stage the runtime tools and package the unpacked app as the existing Windows build does (`scripts\stage-win-tools.mjs`, then `scripts\package-win.ps1 -Slice 3`; see [packaged-windows-app.md](packaged-windows-app.md)).
4. Copy `scrb-apm-filter.exe` into `apps\desktop\release\win-unpacked\resources\bin\`. The packaged setup then writes it into `final-pass.json` as `tools.apmFilter`.
5. Start `Scribe.exe` with `SCRB_ECHO_REMOVAL=1` set, with Echo cancellation on and the Studio preset off.
6. Record twice, identically: speakers at a fixed level (say 50%), desk positions as usual, an AMI clip playing for 3 minutes while six fixed invented sentences are spoken at the mic (three while the clip is quiet, three over its speech).
7. Pass: in both recordings the clip's words are not under "You" and the six sentences are (at most one sentence partly lost, written down). Also compare with the same recording processed with `SCRB_ECHO_REMOVAL` unset, and run the plan's AMI harness for the numbers in its pass rules.
8. Report the result before the detector is switched on by default; the threshold `ECHO_REMOVED_DB` (10 dB) is only a starting value.
