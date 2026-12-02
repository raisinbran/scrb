# Windows 0.3.0 local installer build

## Current result

No installer was produced on Regiurn. The checkout is version `0.3.0` at `6ce21464fb51c1f7b544958477b602f010b59911`. Visual Studio Build Tools 2022 and its x64 compiler are installed. Python and Meson are unavailable; `native/apm-filter/build.cmd` therefore cannot run. Install Python 3.12 x64 and Meson (`python -m pip install meson`) before building the helper. Do not install the app as part of this build.

## Packaging route and remaining integration

Use portable Node 22 (`C:\Users\brand\tools\node22\node-v22.23.4-win-x64`) on `PATH`, build the helper with `native\apm-filter\build.cmd`, then use `scripts\package-win.ps1 -Slice 3` and `scripts\package-win-installer.ps1` with the verified staging directory and `apps\desktop\release\win-unpacked`. The installer script uses `--publish never`; its output is a local `Scribe Setup 0.3.0.exe` under a unique `apps\desktop\release-installer-build-*` directory.

The current slice 3 staging and verification set contains `scrb-capture.exe` and the six existing runtime tools, but not `scrb-apm-filter.exe`. Do not copy the echo helper into `resources\bin` manually: the package verifier requires the executable set and provenance to match staging. Add the echo helper through the in-flight packaging integration, then repeat the local build and record the resulting installer path, size, and exact source commit here.
