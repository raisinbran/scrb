# Build Scribe 0.3.0 locally on Apple Silicon

The standard app and drag-to-install disk image were built from
`6ce21464fb51c1f7b544958477b602f010b59911`. The build used Apple Command Line
Tools, Node 22.23.4, and the existing pinned native assets under
`~/scrb-dev-assets`. See [the macOS packaging plan](../plans/packaged-mac-app.md)
for asset setup. Run these commands from a clean checkout of the source commit.

```sh
export PATH="$HOME/.local/share/scrb-node/current/bin:$PATH"
export SCRB_DEV_ASSETS="$HOME/scrb-dev-assets"
npm ci
bash packages/transcription/scripts/build-ffmpeg.sh
SHERPA_ONNX_DIR="$SCRB_DEV_ASSETS/upstream/sherpa-onnx/build/install" \
  bash packages/transcription/scripts/build-sherpa-sidecar.sh
bash scripts/package-mac.sh

release=apps/desktop/release
app="$release/mac-arm64/Scribe.app"
image="$release/Scribe-0.3.0-arm64-standard.dmg"
codesign --verify --deep --strict "$app"
hdiutil create -volname 'Scribe 0.3.0' -srcfolder "$release/mac-arm64" -format UDZO "$image"
hdiutil verify "$image"
stat -f '%z bytes' "$image"
shasum -a 256 "$image"
```

Keep the disk image local. The build-only package script uses ad-hoc signing
and keeps speech models separate.

## Echo helper status

The verified image uses the standard tool set. The separate
`native/apm-filter/build.sh` requires Meson and Ninja. Ninja is available at
`$SCRB_DEV_ASSETS/tools/venv/bin/ninja`; Meson was missing on the build host.
The app looks for the executable at
`Scribe.app/Contents/Resources/bin/scrb-apm-filter`. The helper build and
integration into a signed image still need verification.
