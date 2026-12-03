#!/usr/bin/env bash
# McCluster Studio on the OVH server (Ubuntu 24.04+, no GPU).
#
# The server's jobs in the studio: write scripts with the local model, render
# shot subsets on CPU (Blender Cycles, a few samples, no bounces), voice lines
# (Kokoro on CPU) and join the final episode. GPU smoothing and sharpening
# stay on the laptop; here FFmpeg does plain 24 fps and 1080p scaling.
#
#   sudo scripts/setup-studio-ovh.sh             dry run: prints every step, changes nothing
#   sudo scripts/setup-studio-ovh.sh --install   installs (each step skipped when already there)
#   sudo scripts/setup-studio-ovh.sh --install --nightly   also adds /etc/cron.d/mccluster-studio
#
# What --install puts on the server, in order:
#   1. apt: ffmpeg, python3-venv, espeak-ng (fallback voice), xz-utils, curl
#   2. Blender 5.2.1 LTS from download.blender.org, checked against Blender's own .sha256
#      (reused if scripts/bootstrap-ovh-game-workstation.sh already installed it)
#   3. Kokoro voice model v1.0 int8 + voices (pinned SHA-256 below)
#   4. a Python venv with kokoro-onnx 0.6.1 and soundfile 0.14.0 from pypi.org
#   5. /opt/mccluster/studio/studio.json (engine cycles, role ovh)
# Everything is free and local; nothing here signs in anywhere.
set -euo pipefail

BLENDER_VERSION="${BLENDER_VERSION:-5.2.1}"
STUDIO_ROOT="${MCCLUSTER_STUDIO_ROOT:-/opt/mccluster/studio}"
TOOLS_ROOT="${MCCLUSTER_GAME_TOOLS_ROOT:-/opt/mccluster/tools}"
WORK_DIR="${MCCLUSTER_STUDIO_WORK:-/var/lib/mccluster/studio}"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
KOKORO_BASE="https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0"
KOKORO_MODEL_SHA="6e742170d309016e5891a994e1ce1559c702a2ccd0075e67ef7157974f6406cb"
KOKORO_VOICES_SHA="bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d"
PIP_PACKAGES=("kokoro-onnx==0.6.1" "soundfile==0.14.0")

INSTALL=0
NIGHTLY=0
for arg in "$@"; do
  case "$arg" in
    --install) INSTALL=1 ;;
    --nightly) NIGHTLY=1 ;;
    -h|--help) sed -n '2,22p' "$0"; exit 0 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

step() { printf '\n== %s\n' "$*"; }
do_or_say() {
  if [[ "$INSTALL" -eq 1 ]]; then "$@"; else printf '   would run: %s\n' "$*"; fi
}

if [[ "$INSTALL" -eq 1 && "${EUID}" -ne 0 ]]; then
  echo "--install must run as root (sudo)" >&2
  exit 1
fi
[[ "$INSTALL" -eq 1 ]] || echo "Dry run. Nothing changes. Add --install to install."

TMP_ROOT="$(mktemp -d /tmp/mccluster-studio.XXXXXX)"
trap 'rm -rf "$TMP_ROOT"' EXIT

fetch_pinned() { # url target sha256
  local url="$1" target="$2" sha="$3"
  if [[ -f "$target" ]] && echo "$sha  $target" | sha256sum -c --quiet - 2>/dev/null; then echo "   already there: $target"; return; fi
  if [[ "$INSTALL" -ne 1 ]]; then echo "   would download $url -> $target (sha256 $sha)"; return; fi
  curl --fail --silent --show-error --location "$url" -o "$target.part"
  echo "$sha  $target.part" | sha256sum -c --quiet - || { rm -f "$target.part"; echo "checksum mismatch: $url" >&2; exit 1; }
  mv "$target.part" "$target"
}

step "1. system packages (ffmpeg, python3-venv, espeak-ng)"
do_or_say apt-get update
do_or_say env DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ffmpeg python3-venv espeak-ng xz-utils curl ca-certificates

step "2. Blender ${BLENDER_VERSION}"
BLENDER_BIN="$TOOLS_ROOT/blender/$BLENDER_VERSION/blender"
if [[ -x "$BLENDER_BIN" ]]; then
  echo "   already there: $BLENDER_BIN"
elif [[ "$INSTALL" -ne 1 ]]; then
  echo "   would download blender-${BLENDER_VERSION}-linux-x64.tar.xz from download.blender.org, check it against blender-${BLENDER_VERSION}.sha256, unpack to $TOOLS_ROOT/blender/$BLENDER_VERSION"
else
  series="${BLENDER_VERSION%.*}"
  archive="blender-${BLENDER_VERSION}-linux-x64.tar.xz"
  base="https://download.blender.org/release/Blender${series}"
  curl --fail --silent --show-error --location "$base/blender-${BLENDER_VERSION}.sha256" -o "$TMP_ROOT/blender.sha256"
  awk -v file="$archive" '$NF == file {print $1 "  " file}' "$TMP_ROOT/blender.sha256" > "$TMP_ROOT/blender-linux.sha256"
  [[ -s "$TMP_ROOT/blender-linux.sha256" ]] || { echo "no checksum for $archive" >&2; exit 1; }
  curl --fail --silent --show-error --location "$base/$archive" -o "$TMP_ROOT/$archive"
  (cd "$TMP_ROOT" && sha256sum -c blender-linux.sha256)
  mkdir -p "$TOOLS_ROOT/blender/$BLENDER_VERSION"
  tar -xJf "$TMP_ROOT/$archive" -C "$TOOLS_ROOT/blender/$BLENDER_VERSION" --strip-components=1
fi

step "3. Kokoro voice model"
do_or_say mkdir -p "$STUDIO_ROOT/models/kokoro" "$WORK_DIR/assets" "$WORK_DIR/queue"
if [[ "$INSTALL" -eq 1 ]]; then
  fetch_pinned "$KOKORO_BASE/kokoro-v1.0.int8.onnx" "$STUDIO_ROOT/models/kokoro/kokoro-v1.0.int8.onnx" "$KOKORO_MODEL_SHA"
  fetch_pinned "$KOKORO_BASE/voices-v1.0.bin" "$STUDIO_ROOT/models/kokoro/voices-v1.0.bin" "$KOKORO_VOICES_SHA"
else
  echo "   would download kokoro-v1.0.int8.onnx (92.4 MB) and voices-v1.0.bin (28.2 MB), checked against pinned SHA-256"
fi

step "4. voice environment"
if [[ ! -x "$STUDIO_ROOT/venv/bin/python" ]]; then do_or_say python3 -m venv "$STUDIO_ROOT/venv"; fi
do_or_say "$STUDIO_ROOT/venv/bin/python" -m pip install --disable-pip-version-check "${PIP_PACKAGES[@]}"

step "5. studio.json"
CONFIG="$STUDIO_ROOT/studio.json"
CONFIG_TEXT="$(cat <<JSON
{
  "role": "ovh",
  "engine": "cycles",
  "cycles_samples": 16,
  "encoder": "libx264",
  "work_dir": "$WORK_DIR",
  "assets_dir": "$WORK_DIR/assets",
  "queue_dir": "$WORK_DIR/queue",
  "tts": ["kokoro", "system", "silent"],
  "tools": {
    "blender": "$BLENDER_BIN",
    "kokoro_python": "$STUDIO_ROOT/venv/bin/python",
    "kokoro_model": "$STUDIO_ROOT/models/kokoro/kokoro-v1.0.int8.onnx",
    "kokoro_voices": "$STUDIO_ROOT/models/kokoro/voices-v1.0.bin"
  }
}
JSON
)"
if [[ "$INSTALL" -eq 1 ]]; then
  printf '%s\n' "$CONFIG_TEXT" > "$CONFIG"
  if id mccluster-core >/dev/null 2>&1; then chown -R mccluster-core: "$WORK_DIR"; fi
  echo "   wrote $CONFIG"
else
  echo "   would write $CONFIG:"; printf '%s\n' "$CONFIG_TEXT" | sed 's/^/     /'
fi

if [[ "$NIGHTLY" -eq 1 ]]; then
  step "6. nightly queue (cron, 01:00 to 07:00 server time)"
  CRON_LINE="0 1 * * * mccluster-core cd $REPO_ROOT/core && MCCLUSTER_STUDIO_CONFIG=$CONFIG node src/studio/cli.mjs queue run --until 07:00 >> $WORK_DIR/nightly.log 2>&1"
  if [[ "$INSTALL" -eq 1 ]]; then printf '%s\n' "$CRON_LINE" > /etc/cron.d/mccluster-studio; echo "   wrote /etc/cron.d/mccluster-studio"
  else echo "   would write /etc/cron.d/mccluster-studio: $CRON_LINE"; fi
fi

step "checks"
if [[ "$INSTALL" -eq 1 ]]; then
  "$BLENDER_BIN" --background --factory-startup --version | head -n1
  ffmpeg -hide_banner -version | head -n1
  "$STUDIO_ROOT/venv/bin/python" -c "import kokoro_onnx, soundfile; print('voice packages load')"
  (cd "$REPO_ROOT/core" && MCCLUSTER_STUDIO_CONFIG="$CONFIG" node src/studio/cli.mjs doctor) || true
  echo
  echo "Done. Try: cd $REPO_ROOT/core && MCCLUSTER_STUDIO_CONFIG=$CONFIG node src/studio/cli.mjs demo"
else
  echo "   skipped in a dry run. Run again with --install to install."
fi
