# Build and install Scribe on Windows

This guide builds the Scribe installer on a Windows 11 PC and installs it. One command does the
build. The first time, you set up the PC once (Part 1). After that, each new build is Part 2 and
Part 3 only.

- **Needs:** Windows 11 on an x64 PC. Run `winver` to check the version.
- **Admin rights:** not needed to build or to install.
- **Time:** the one-time setup takes the longest. A later build is one command.

## Part 1: Set up the build PC (once)

### 1. Install the tools

| What                                          | Where it must be                                                                                                  |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Git                                           | On `PATH`, so `git` works in a Command Prompt                                                                     |
| Visual C++ Build Tools (x64 compiler)         | `C:\BuildTools`. If it is somewhere else, set `SCRB_VCVARS64` to the full path of its `vcvars64.bat`              |
| Node, the exact version in `.nvmrc` (22.23.4) | Any folder. You give the folder in the settings file below; it does not need to be on `PATH`                      |
| Python with `meson` installed                 | Any folder, for example a Python virtual environment's `Scripts` folder. You give the folder in the settings file |

The build stops with a clear message if the Node version is wrong, `meson` is missing, or
`vcvars64.bat` cannot be found.

### 2. Get the scrb folder

In a Command Prompt (not "Run as administrator"):

```
git clone https://github.com/raisinbran/scrb.git
cd scrb
```

### 3. Have the prebuilt tools ready

Scribe bundles speech and audio tools that the build does not compile itself. Each one needs a
folder on this PC. The settings file in step 4 asks for these folders.

| Settings key    | What the folder holds                                                      | Where it comes from                                                                                                                                                             |
| --------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `whisperBin`    | `whisper-cli.exe`, `whisper-server.exe`, `whisper-vad-speech-segments.exe` | Built with MSVC and CMake from whisper.cpp at the pinned commit `284029c07012d2000941a08d38a31ffb71f4734e` ([plan, section 4](../plans/packaged-windows-app.md))                |
| `whisperSource` | The whisper.cpp git checkout those tools were built from                   | The same checkout. Git Bash: `scripts/dev-assets.sh upstream` clones it to `%USERPROFILE%\scrb-dev-assets\upstream\whisper.cpp`                                                 |
| `sherpaBin`     | `scrb-sherpa.exe`                                                          | Built from `packages/transcription/native/scrb-sherpa.cpp`. The repository has no Windows build command for it (unverified)                                                     |
| `sherpaLib`     | The sherpa-onnx DLLs                                                       | The `lib` folder of the sherpa-onnx v2.0.1 Windows release, unpacked by `scripts/dev-assets.sh diarization` in Git Bash under `%USERPROFILE%\scrb-dev-assets\tools\sherpa-onnx` |
| `sherpaArchive` | The sherpa-onnx release archive file                                       | `%USERPROFILE%\scrb-dev-assets\tools\sherpa-onnx\sherpa-onnx-v2.0.1-win-x64-shared-MD-Release-no-tts.tar.bz2`, from the same command                                            |
| `ffmpegBin`     | `ffmpeg.exe`, `ffprobe.exe`                                                | `packages\transcription\.bin` after `bash packages/transcription/scripts/build-ffmpeg.sh` in an MSYS2 UCRT64 shell (CI builds it the same way)                                  |
| `nodeDir`       | `node.exe`                                                                 | The Node folder from step 1                                                                                                                                                     |
| `pythonDir`     | The `python.exe` that has `meson`                                          | The Python folder from step 1                                                                                                                                                   |

If this PC has built Scribe before, these folders already exist; point the settings file at them.
The repository does not record where they are on a given PC.

### 4. Create and fill in the settings file

Run the build once. On the first run it only creates the settings file and stops:

```
scripts\build-win-installer.cmd
```

Open `%USERPROFILE%\scrb-win-build-tools.json` in Notepad. Fill in every empty path. The `help`
part says what each one is. In this file, each backslash in a path is written twice:

```json
"whisperBin": "C:\\scrb-tools\\whisper\\bin",
```

`runtimeDirs` can stay empty. The Visual C++ runtime is then found automatically.

### 5. Check the setup

```
scripts\build-win-installer.cmd -CheckOnly
```

It checks the settings file, Node, `meson`, the Build Tools and the scrb folder, and builds
nothing. Fix whatever it reports, then run it again until it prints
`Setup check passed. Nothing was built.`

## Part 2: Build the installer

1. Open a Command Prompt (not as administrator) in the scrb folder.
2. Make sure the folder is on `main` with nothing changed:

   ```
   git switch main
   git status
   ```

   `git status` must say there is nothing to commit and no untracked files. If it lists files,
   commit, move or delete them first. The build refuses to run otherwise, so the installer always
   matches `main` exactly.

3. Build:

   ```
   scripts\build-win-installer.cmd
   ```

The command updates the folder to the latest `main`, installs packages, builds the capture helper
and the echo filter, stages the tools, builds and checks the app and the installer, and checks the
installer against its source commit. It never installs or opens the app.

When it finishes it prints `Done. Nothing was installed.` and three lines:

- **Folder:** a new folder under `%USERPROFILE%\Scribe installers`, named
  `Scribe-<version>-<commit>-<date and time>`
- **Installer:** `Scribe Setup <version>.exe`, inside that folder
- **SHA-256:** the installer's fingerprint, also saved in `build-record.json` in that folder

## Part 3: Install

1. **Copy the whole installer folder** to the PC you install on, if that is a different PC. Copy
   the folder, not only the `.exe`.
2. **Check the fingerprint.** In PowerShell, inside the copied folder:

   ```powershell
   Get-FileHash -Algorithm SHA256 '.\Scribe Setup <version>.exe'
   ```

   Compare the `Hash` with `installerSha256` in `build-record.json` (letter case does not matter).
   If they differ, do not install; build again.

3. **Quit Scribe** if it is open.
4. **Double-click `Scribe Setup <version>.exe`.** It installs for your Windows account only, asks
   no questions and needs no admin password. It does not open Scribe when it finishes.
   - If the installer was copied from another PC, Windows may show "Windows protected your PC"
     because it is unsigned. Choose **More info**, then **Run anyway**. (From the packaging plan;
     not recorded on a real install.)
   - It installs to `%LOCALAPPDATA%\Programs\Scribe` (from the packaging plan; unverified).
5. **Open Scribe** from the Start menu.

**Updating:** run a newer installer the same way. It replaces the app and keeps your library,
settings and models.

**Uninstalling:** Windows **Settings > Apps > Installed apps > Scribe > Uninstall**. Your library,
settings and models stay on the PC.

## Part 4: Speech models

Recording needs five speech-model files (806 MB) in `%LOCALAPPDATA%\Scribe\models`. Until they
are there, the title bar shows **Setup incomplete**.

- **With internet:** in Scribe, open **Settings > Models** and choose **Download models**. When
  it finishes, Scribe either restarts by itself or shows **Models ready. Reopen Scribe to
  finish.** In that case, quit and reopen it.
- **Without internet on that PC:** build a model folder on the build PC and copy it over. Follow
  [Windows offline speech-model handover](../windows-model-handover.md).

## If the build stops

| Message starts with                                | What to do                                                         |
| -------------------------------------------------- | ------------------------------------------------------------------ |
| `Created ...scrb-win-build-tools.json`             | Normal on the first run. Fill in the file (Part 1, step 4)         |
| `These settings ... are empty or point to nothing` | Fix the listed paths in the settings file                          |
| `Node v22.23.4 is required`                        | Point `nodeDir` at a folder with that exact Node version           |
| `meson check ... failed`                           | Point `pythonDir` at the Python that has `meson` installed         |
| `Visual C++ x64 environment is missing`            | Install the Build Tools in `C:\BuildTools`, or set `SCRB_VCVARS64` |
| `The scrb folder is on branch ...`                 | Run `git switch main`                                              |
| `The scrb folder has changes or untracked files`   | Commit, move or delete the files it lists                          |

## More detail

- [Windows 0.3.0 local installer build](../packaging/windows-0.3.0-local-build.md): the same steps
  by hand.
- `scripts/build-win-installer.ps1`: the build script itself. Where this guide and the script
  differ, the script decides.
