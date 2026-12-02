# Windows benchmark clip

On Windows, the Slice 3 packaging route creates a 30-second mono 16 kHz WAV in `apps/desktop/build/win-stage/benchmark/clip.wav`. It uses the built-in Windows speech voices and the already staged FFmpeg tools; no audio dependency or external recording is needed. The generated file is ignored by Git and copied to `resources/benchmark` in the unpacked app, alongside `SOURCE.txt`.

From the repository root, stage the verified Slice 3 runtime tools using the Windows staging steps in [the packaged Windows build plan](../plans/packaged-windows-app.md), then run:

```powershell
.\scripts\package-win.ps1 -Slice 3
.\scripts\package-win-installer.ps1 `
  -StagingDirectory .\apps\desktop\build\win-stage\bin `
  -PrepackagedDirectory .\apps\desktop\release\win-unpacked
```

The installer script only builds and reports the installer; it does not install or upload it. Keep the generated WAV and installer out of Git and external storage.
