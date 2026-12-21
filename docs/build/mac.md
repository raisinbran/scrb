# Build and install Scribe on a Mac

This guide builds `Scribe.app` on your Mac and installs it in `/Applications`. The first time,
you set up the Mac once (Part 1). After that, each new build is Part 2 only.

- **Needs:** a Mac with Apple silicon (M1 or later). Recording the other side of a meeting uses
  macOS system audio taps, which need macOS 14.2 or later (from the
  [packaging plan](../plans/packaged-mac-app.md)).
- **Admin password:** not needed, unless macOS refuses the copy into `/Applications`.
- **Where to type the commands:** Terminal, in the scrb folder unless a step says otherwise.

## Part 1: Set up the Mac (once)

### 1. Install Apple's command line tools

```sh
xcode-select --install
```

This gives the compilers and the `codesign` tool the build uses. If it says they are already
installed, go on.

### 2. Install Node

The build needs Node 22.23.4 (the version in `.nvmrc`). The build script looks for it first in
`~/.local/share/scrb-node/current/bin`, and otherwise uses the `node` on your `PATH`. The
repository does not say how Node was put in that folder (unverified); any install of that exact
version works. Check it with:

```sh
node --version
```

### 3. Get the scrb folder

```sh
git clone https://github.com/raisinbran/scrb.git
cd scrb
```

### 4. Download and build the native assets

These are the speech tools' source code, the build tools and the speech models. They are too large
for git, so a script puts them in `~/scrb-dev-assets` and checks every download against its
SHA-256. Run these five in order:

```sh
scripts/dev-assets.sh upstream
scripts/dev-assets.sh tools
scripts/dev-assets.sh asr
scripts/dev-assets.sh diarization
scripts/dev-assets.sh build
```

The last one compiles whisper.cpp, llama.cpp and sherpa-onnx and takes a while. Avoid
`scripts/dev-assets.sh` with no group: that also downloads test audio and the optional summary
model (about 16 GB), which the app build does not need.

### 5. Install packages and build the two local tools

```sh
export PATH="$HOME/.local/share/scrb-node/current/bin:$PATH"
export SCRB_DEV_ASSETS="$HOME/scrb-dev-assets"
npm ci
bash packages/transcription/scripts/build-ffmpeg.sh
SHERPA_ONNX_DIR="$SCRB_DEV_ASSETS/upstream/sherpa-onnx/build/install" \
  bash packages/transcription/scripts/build-sherpa-sidecar.sh
```

These put `ffmpeg`, `ffprobe` and `scrb-sherpa` in `packages/transcription/.bin`. They stay there
for later builds, so you only redo this step if the build says one is missing.

The build also compiles the audio filter used by automatic gain control, which needs meson and
ninja (for example `brew install meson ninja`). The first build downloads the pinned WebRTC audio
processing source.

## Part 2: Build and install

1. **Quit Scribe** (Cmd+Q) if it is open. The install refuses to run while Scribe is open.
2. **Update to the latest `main`:**

   ```sh
   git switch main
   git pull
   export PATH="$HOME/.local/share/scrb-node/current/bin:$PATH"
   npm ci
   ```

3. **Build and install:**

   ```sh
   scripts/package-mac.sh --install
   ```

   It builds the capture helper, copies the tools into the app, builds the app, signs it ad hoc
   and checks the signature. Then it replaces `/Applications/Scribe.app`. Your library, settings
   and models are not touched. It ends with `Installed. Open it from /Applications.`

   To build without installing, leave out `--install`. The app is then at
   `apps/desktop/release/mac-arm64/Scribe.app`.

4. **Open Scribe** from `/Applications`.

The first time it records, macOS asks to allow **Microphone** and **System Audio Recording** for
Scribe. Allow both. Because each build is signed ad hoc, macOS may ask again after a rebuild
(from the [packaging plan](../plans/packaged-mac-app.md), section 3). It may also ask once about
the Documents folder, where the default library lives.

A build made on this Mac opens without a Gatekeeper warning. If you copy `Scribe.app` to another
Mac, the first open there needs right-click, **Open** (from the packaging plan; unverified).

## Part 3: Speech models

Recording needs five speech-model files (806 MB) in
`~/Library/Application Support/Scribe/models`. Until they are there, the title bar shows
**Setup incomplete**. Either way works:

- **In the app:** open **Settings > Models** and choose **Download models**. When it finishes,
  Scribe either restarts by itself or shows **Models ready. Reopen Scribe to finish.** In that
  case, quit and reopen it.
- **From the files you already downloaded in Part 1:**

  ```sh
  scripts/package-mac.sh --install-models
  ```

  It checks each file's SHA-256 and refuses any that differ. Reopen Scribe afterwards.

## If the build stops

| Message starts with                             | What to do                                                                    |
| ----------------------------------------------- | ----------------------------------------------------------------------------- |
| `Unexpected source revision at ...`             | Run `scripts/dev-assets.sh upstream`, then `scripts/dev-assets.sh build`      |
| `Missing FFmpeg tools in this checkout`         | Run the `build-ffmpeg.sh` line from Part 1, step 5                            |
| `Missing sherpa sidecar in this checkout`       | Run the `build-sherpa-sidecar.sh` lines from Part 1, step 5                   |
| `Missing required license/notice`               | Run the Part 1, step 4 commands again                                         |
| `Scribe is running. Quit it (Cmd+Q)`            | Quit Scribe, then run the command again                                       |
| `Missing ... (run scripts/dev-assets.sh first)` | For `--install-models`: run `scripts/dev-assets.sh diarization`               |
| `Hash differs, not copied`                      | Run `scripts/dev-assets.sh asr` and `scripts/dev-assets.sh diarization` again |

## More detail

- The comments at the top of `scripts/package-mac.sh` list its three modes. Where this guide and
  the script differ, the script decides.
- [Mac 0.3.0 local build record](../packaging/mac-arm64-local-0.3.0.md): one past build, including
  making a disk image.
- [Packaged Mac app plan](../plans/packaged-mac-app.md): why the app is built this way.
