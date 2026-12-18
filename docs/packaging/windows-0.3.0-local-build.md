# Windows 0.3.0 local installer build

> For the current step-by-step build and install guide, see [docs/build/windows.md](../build/windows.md).

## One command (Regiurn)

From the scrb folder on Regiurn, in a normal (not administrator) window:

```
scripts\build-win-installer.cmd
```

The scrb folder must already be on `main` with no uncommitted changes and no untracked files, or the script stops. It then updates to the latest `main`, runs `npm ci`, builds both native helpers, stages the eight runtime tools, builds and checks the app and the per-user installer, and verifies the installer against its source commit. It never installs, launches or uploads anything. The installer, its candidate manifest, `PROVENANCE.json`, `DEPENDENCY-AUDIT.json` and a `build-record.json` with every hash land in a new folder under `%USERPROFILE%\Scribe installers`, and the window prints the installer's SHA-256.

The first run creates `%USERPROFILE%\scrb-win-build-tools.json` and stops. Fill in where Regiurn keeps the prebuilt whisper.cpp, sherpa-onnx and FFmpeg files, Node 22 and the Meson Python (each entry's help text says which). Later runs need nothing else. `scripts\build-win-installer.cmd -CheckOnly` checks that setup without building.

## The same steps by hand

On Regiurn, put portable Node 22 and the Meson virtual environment on `PATH`, then run `native\apm-filter\build.cmd`. Stage the pinned Windows tools together with `native\windows-capture\build\bin\scrb-capture.exe` and `native\apm-filter\build\scrb-apm-filter.exe` using `scripts\stage-win-tools.mjs` and both `--capture-bin` and `--apm-filter-bin`. Build and verify with `scripts\package-win.ps1 -Slice 4`, then create the per-user installer with `scripts\package-win-installer.ps1 -Slice 4 -StagingDirectory apps\desktop\build\win-stage\bin -PrepackagedDirectory apps\desktop\release\win-unpacked`. The installer script uses `--publish never`; do not install the output.
