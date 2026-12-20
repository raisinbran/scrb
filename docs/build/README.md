# Build and install Scribe

Start here to build Scribe from this repository and install it on your own computer. Each guide
goes from a fresh computer to a working app, step by step.

| Computer                              | Guide                 | What you end up with                                                               |
| ------------------------------------- | --------------------- | ---------------------------------------------------------------------------------- |
| Windows 11 (x64)                      | [Windows](windows.md) | A per-user installer (`Scribe Setup <version>.exe`), then Scribe in the Start menu |
| Mac with Apple silicon (M1 and later) | [Mac](mac.md)         | `Scribe.app` in `/Applications`                                                    |
| Linux                                 | Not supported yet     | Nothing. The repository has no Linux build or installer.                           |

## What every build has in common

- **Built on your own computer.** Neither guide downloads a finished app. You build it from `main`.
- **Speech models are separate.** The app does not contain its speech models (about 806 MB). After
  installing, get them from **Settings > Models > Download models**, or copy them in by hand as
  each guide explains. Without them, the title bar shows **Setup incomplete** and recording is
  blocked.
- **Your recordings and settings are kept.** Installing a newer build over an older one does not
  touch your library, settings or models.
- **Personal use.** The Mac app is signed ad hoc and the Windows installer is unsigned, so both are
  meant for your own computers, not for handing to other people.

## Linux

Linux is not supported yet. There is no Linux capture helper, packaging script or installer in the
repository, so these guides do not cover it.

## Older and more detailed records

These are background, not steps to follow. Where they differ from the guides above, the build
scripts decide.

- [Windows 0.3.0 local installer build](../packaging/windows-0.3.0-local-build.md)
- [Windows offline speech-model handover](../windows-model-handover.md)
- [Mac 0.3.0 local build record](../packaging/mac-arm64-local-0.3.0.md)
- [Packaged Mac app plan](../plans/packaged-mac-app.md) and
  [packaged Windows app plan](../plans/packaged-windows-app.md)
