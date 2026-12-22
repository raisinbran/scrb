# Build Scribe 0.3.0 locally on Apple Silicon

> For the current step-by-step build and install guide, see [docs/build/mac.md](../build/mac.md).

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

The package script writes `PROVENANCE.json`, `DEPENDENCY-AUDIT.json` and the
license inventory for the standard build. They describe the standard build
only.

## Build and bundle the echo helper

The echo image is an experimental derivative of the standard app, not an
audited package. Its helper, the notices copied beside it and the re-signature
are not covered by the standard build's `PROVENANCE.json` or
`DEPENDENCY-AUDIT.json`, which stay in the copy as standard-build-only records.
Only the helper hash, written to `APM-BUILD.txt`, and the checks below cover
the additions. Do not install or share the echo image as an audited release.

Install Meson 1.12.1 in a temporary Python environment. Use the Ninja binary
from the pinned native assets. From a fresh helper build directory, run the
helper script. On this source commit, its first compilation stops where the
Windows-only flags cause Apple Clang to look for `winsock2.h`. Replace those
flags in the generated Ninja file with the flags used by the pinned WebRTC
build on Apple Silicon, then compile the helper target.

```sh
python3 -m venv /private/tmp/scrb-mac-030-meson
/private/tmp/scrb-mac-030-meson/bin/python -m pip install 'meson==1.12.1'
export PATH="/private/tmp/scrb-mac-030-meson/bin:$SCRB_DEV_ASSETS/tools/venv/bin:$PATH"
bash native/apm-filter/build.sh
```

After the expected `winsock2.h` failure, run the following from the repo root.

```sh
python3 - <<'PY'
from pathlib import Path

ninja = Path('native/apm-filter/build/build.ninja')
contents = ninja.read_text()
windows_flags = '-DWEBRTC_WIN -DNOMINMAX'
mac_flags = '-DWEBRTC_POSIX -DWEBRTC_MAC -DWEBRTC_ARCH_ARM64'
assert contents.count(windows_flags) == 1
ninja.write_text(contents.replace(windows_flags, mac_flags))
PY
meson compile -C native/apm-filter/build scrb-apm-filter

release="$PWD/apps/desktop/release"
echo_dir="$release/mac-arm64-echo"
app="$echo_dir/Scribe.app"
helper="$PWD/native/apm-filter/build/scrb-apm-filter"
image="$release/Scribe-0.3.0-arm64-echo.dmg"
test "$(lipo -archs "$helper")" = arm64
# Fail closed: every linked library must be a system library or framework.
if otool -L "$helper" | tail -n +2 | awk '{print $1}' \
  | grep -vE '^(/usr/lib/|/System/Library/)'; then
  echo 'unexpected non-system dependency in helper' >&2
  exit 1
fi
# The built WebRTC source must match the revision pinned in the wrap file.
pinned="$(awk -F' = ' '$1=="revision"{print $2}' native/apm-filter/subprojects/webrtc-audio-processing.wrap)"
built="$(git -C native/apm-filter/subprojects/webrtc-audio-processing rev-parse HEAD)"
test "$pinned" = "$built"
mkdir "$echo_dir"
ditto "$release/mac-arm64/Scribe.app" "$app"
bin="$app/Contents/Resources/bin"
install -m 755 "$helper" "$bin/scrb-apm-filter"
cp third_party/licenses/webrtc-*.txt third_party/licenses/abseil-cpp-Apache-2.0.txt "$bin/licenses/"
codesign --force --sign - "$bin/scrb-apm-filter"
(
  printf 'Meson 1.12.1; WebRTC %s; Abseil 20240722.0\n' "$built"
  cd "$bin"
  shasum -a 256 scrb-apm-filter
) > "$bin/APM-BUILD.txt"
codesign --force --sign - "$app"
codesign --verify --deep --strict "$app"
hdiutil create -volname 'Scribe 0.3.0 Echo' -srcfolder "$echo_dir" -format UDZO "$image"
hdiutil verify "$image"
stat -f '%z bytes' "$image"
shasum -a 256 "$image"
```

Verify that the mounted image contains Scribe 0.3.0 and the arm64 helper.
The image built with these steps also passed bundle signature and helper
checksum verification after being mounted read-only. These checks show the
bundle is intact and ad-hoc signed. They are not a runtime provenance check:
the installed echo comparison is still pending. The dependency and revision
checks above were added after that build and have not been rerun on it.

For the focused tests, use the signed bundled helper and canonicalize
`TMPDIR` so that the scratch-path assertion compares paths under the same
directory spelling on macOS.

```sh
export SCRB_APM_FILTER="$bin/scrb-apm-filter"
export TMPDIR="$(python3 -c 'import os; print(os.path.realpath(os.environ["TMPDIR"]))')"
npm exec -- vitest run packages/transcription/test/noise-filter.test.ts packages/transcription/test/final-pass-noise-filter.test.ts apps/desktop/src/main/packaged-setup.test.ts -t 'invented echo|with the real helper|adds the echo canceller helper'
```
