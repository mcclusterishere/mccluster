#!/usr/bin/env bash
# McCluster Studio on a Mac (optional third machine). Apple Silicon or Intel, macOS 13+.
#
# A Mac can take whole shot subsets: Blender renders on Metal (Eevee), RIFE and
# Real-ESRGAN run on Metal through Vulkan-on-Metal builds, and FFmpeg encodes with
# the built-in hardware encoder (h264_videotoolbox).
#
#   scripts/setup-studio-mac.sh             dry run: prints every step, changes nothing
#   scripts/setup-studio-mac.sh --install   installs into ~/.mccluster-studio (no sudo)
#
# What --install puts on the Mac, in order:
#   1. Homebrew packages ffmpeg and espeak-ng, and the Blender app (brew cask).
#      Homebrew itself must already be there; this script never installs it.
#   2. Real-ESRGAN ncnn v0.2.5.0 macOS build (pinned SHA-256)
#   3. RIFE ncnn 20221029 macOS build (pinned SHA-256)
#   4. Kokoro voice model v1.0 int8 + voices (pinned SHA-256)
#   5. a Python venv with kokoro-onnx 0.6.1 and soundfile 0.14.0 from pypi.org
#   6. ~/.mccluster-studio/studio.json (role mac, engine eevee, encoder h264_videotoolbox)
# Everything is free and local; nothing here signs in anywhere.
set -euo pipefail

ROOT="${MCCLUSTER_STUDIO_HOME:-$HOME/.mccluster-studio}"
WORK_DIR="${MCCLUSTER_STUDIO_WORK:-$HOME/Movies/McCluster Studio}"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ESRGAN_URL="https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesrgan-ncnn-vulkan-20220424-macos.zip"
ESRGAN_SHA="e0ad05580abfeb25f8d8fb55aaf7bedf552c375b5b4d9bd3c8d59764d2cc333a"
RIFE_URL="https://github.com/nihui/rife-ncnn-vulkan/releases/download/20221029/rife-ncnn-vulkan-20221029-macos.zip"
RIFE_SHA="4a63a1f3c9c715773c57d2ee51df1b315ed20cd6c63103e45c483ecc4400b595"
KOKORO_BASE="https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0"
KOKORO_MODEL_SHA="6e742170d309016e5891a994e1ce1559c702a2ccd0075e67ef7157974f6406cb"
KOKORO_VOICES_SHA="bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d"
PIP_PACKAGES=("kokoro-onnx==0.6.1" "soundfile==0.14.0")
BLENDER_APP="/Applications/Blender.app/Contents/MacOS/Blender"

INSTALL=0
for arg in "$@"; do
  case "$arg" in
    --install) INSTALL=1 ;;
    -h|--help) sed -n '2,20p' "$0"; exit 0 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

step() { printf '\n== %s\n' "$*"; }
do_or_say() {
  if [[ "$INSTALL" -eq 1 ]]; then "$@"; else printf '   would run: %s\n' "$*"; fi
}
sha_ok() { [[ -f "$1" ]] && [[ "$(shasum -a 256 "$1" | cut -d' ' -f1)" == "$2" ]]; }
fetch_pinned() { # url target sha256
  local url="$1" target="$2" sha="$3"
  if sha_ok "$target" "$sha"; then echo "   already there: $target"; return; fi
  if [[ "$INSTALL" -ne 1 ]]; then echo "   would download $url -> $target (sha256 $sha)"; return; fi
  curl --fail --silent --show-error --location "$url" -o "$target.part"
  sha_ok "$target.part" "$sha" || { rm -f "$target.part"; echo "checksum mismatch: $url" >&2; exit 1; }
  mv "$target.part" "$target"
}

[[ "$(uname -s)" == "Darwin" ]] || { echo "this script is for macOS" >&2; exit 1; }
[[ "$INSTALL" -eq 1 ]] || echo "Dry run. Nothing changes. Add --install to install."

step "1. Homebrew packages (ffmpeg, espeak-ng, Blender)"
if ! command -v brew >/dev/null 2>&1; then
  echo "   Homebrew is not installed. Install it yourself from brew.sh, then run this again." >&2
  [[ "$INSTALL" -eq 1 ]] && exit 1
else
  do_or_say brew install ffmpeg espeak-ng
  if [[ -x "$BLENDER_APP" ]]; then echo "   already there: Blender.app"; else do_or_say brew install --cask blender; fi
fi

do_or_say mkdir -p "$ROOT/downloads" "$ROOT/tools" "$ROOT/models/kokoro" "$WORK_DIR/assets" "$WORK_DIR/queue"

step "2. Real-ESRGAN (sharpening)"
ESRGAN_BIN="$ROOT/tools/realesrgan/realesrgan-ncnn-vulkan"
if [[ -x "$ESRGAN_BIN" ]]; then echo "   already there: $ESRGAN_BIN"; else
  fetch_pinned "$ESRGAN_URL" "$ROOT/downloads/realesrgan-macos.zip" "$ESRGAN_SHA"
  if [[ "$INSTALL" -eq 1 ]]; then
    mkdir -p "$ROOT/tools/realesrgan" && unzip -q -o "$ROOT/downloads/realesrgan-macos.zip" -d "$ROOT/tools/realesrgan"
    chmod +x "$ESRGAN_BIN"
    xattr -dr com.apple.quarantine "$ROOT/tools/realesrgan" 2>/dev/null || true
  fi
fi

step "3. RIFE (smoothing)"
RIFE_BIN="$ROOT/tools/rife-ncnn-vulkan-20221029-macos/rife-ncnn-vulkan"
if [[ -x "$RIFE_BIN" ]]; then echo "   already there: $RIFE_BIN"; else
  fetch_pinned "$RIFE_URL" "$ROOT/downloads/rife-macos.zip" "$RIFE_SHA"
  if [[ "$INSTALL" -eq 1 ]]; then
    unzip -q -o "$ROOT/downloads/rife-macos.zip" -d "$ROOT/tools"
    chmod +x "$RIFE_BIN"
    xattr -dr com.apple.quarantine "$ROOT/tools/rife-ncnn-vulkan-20221029-macos" 2>/dev/null || true
  fi
fi

step "4. Kokoro voice model"
fetch_pinned "$KOKORO_BASE/kokoro-v1.0.int8.onnx" "$ROOT/models/kokoro/kokoro-v1.0.int8.onnx" "$KOKORO_MODEL_SHA"
fetch_pinned "$KOKORO_BASE/voices-v1.0.bin" "$ROOT/models/kokoro/voices-v1.0.bin" "$KOKORO_VOICES_SHA"

step "5. voice environment"
if [[ ! -x "$ROOT/venv/bin/python" ]]; then do_or_say python3 -m venv "$ROOT/venv"; fi
do_or_say "$ROOT/venv/bin/python" -m pip install --disable-pip-version-check "${PIP_PACKAGES[@]}"

step "6. studio.json"
CONFIG="$ROOT/studio.json"
CONFIG_TEXT="$(cat <<JSON
{
  "role": "mac",
  "engine": "eevee",
  "encoder": "h264_videotoolbox",
  "work_dir": "$WORK_DIR",
  "assets_dir": "$WORK_DIR/assets",
  "queue_dir": "$WORK_DIR/queue",
  "tts": ["kokoro", "system", "silent"],
  "tools": {
    "blender": "$BLENDER_APP",
    "rife": "$ROOT/tools/rife-ncnn-vulkan-20221029-macos/rife-ncnn-vulkan",
    "rife_model": "$ROOT/tools/rife-ncnn-vulkan-20221029-macos/rife-v4.6",
    "realesrgan": "$ROOT/tools/realesrgan/realesrgan-ncnn-vulkan",
    "realesrgan_models": "$ROOT/tools/realesrgan/models",
    "kokoro_python": "$ROOT/venv/bin/python",
    "kokoro_model": "$ROOT/models/kokoro/kokoro-v1.0.int8.onnx",
    "kokoro_voices": "$ROOT/models/kokoro/voices-v1.0.bin"
  }
}
JSON
)"
if [[ "$INSTALL" -eq 1 ]]; then
  printf '%s\n' "$CONFIG_TEXT" > "$CONFIG"; echo "   wrote $CONFIG"
  rm -rf "$ROOT/downloads"
else
  echo "   would write $CONFIG:"; printf '%s\n' "$CONFIG_TEXT" | sed 's/^/     /'
fi

step "checks"
if [[ "$INSTALL" -eq 1 ]]; then
  "$BLENDER_APP" --background --factory-startup --version | head -n1
  ffmpeg -hide_banner -version | head -n1
  "$ROOT/venv/bin/python" -c "import kokoro_onnx, soundfile; print('voice packages load')"
  (cd "$REPO_ROOT/core" && node src/studio/cli.mjs doctor) || true
  echo
  echo "Done. Try: cd $REPO_ROOT/core && node src/studio/cli.mjs demo"
else
  echo "   skipped in a dry run. Run again with --install to install."
fi
