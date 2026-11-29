#!/bin/sh
# Long-lived isolated staging on this Mac, kept running by launchd at login:
#   org.mccluster.staging.core   the staging Core in persistent mode (database, ports, certificate kept)
#   org.mccluster.staging.relay  the Thunderbolt-only relay to the Core's worker port   (optional)
#   org.mccluster.staging.kit    the no-secrets pairing kit on the Thunderbolt address  (optional)
# Usage: persistent-staging.sh install [THUNDERBOLT_IPV4] | uninstall | status
# Staging only: no production database, deployment or credential is involved.
set -eu
ROOT=$(cd "$(dirname "$0")/../.." && pwd -P)
BASE="$HOME/Library/Application Support/McCluster Staging"
PERSIST="$BASE/persistent"; KIT="$BASE/imac-kit"; AGENTS="$HOME/Library/LaunchAgents"
NODE=$(command -v node || true); PGLITE=${PGLITE_MODULE_PATH:-}
DOMAIN="gui/$(id -u)"
xml() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }
plist() { # label, log, env-xml, program args...
  label=$1; log=$2; envxml=$3; shift 3
  args=""; for a in "$@"; do args="$args<string>$(xml "$a")</string>"; done
  cat > "$AGENTS/$label.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>$label</string>
<key>ProgramArguments</key><array>$args</array>
<key>WorkingDirectory</key><string>$(xml "$ROOT")</string>
<key>EnvironmentVariables</key><dict>$envxml</dict>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>15</integer>
<key>ProcessType</key><string>Background</string><key>Umask</key><integer>63</integer>
<key>StandardOutPath</key><string>$(xml "$log")</string><key>StandardErrorPath</key><string>$(xml "$log")</string>
</dict></plist>
PLIST
  chmod 600 "$AGENTS/$label.plist"; plutil -lint "$AGENTS/$label.plist" >/dev/null
  launchctl bootout "$DOMAIN" "$AGENTS/$label.plist" 2>/dev/null || true
  launchctl bootstrap "$DOMAIN" "$AGENTS/$label.plist"
}
case "${1:-status}" in
  install)
    [ -n "$PGLITE" ] && [ -f "$PGLITE" ] || { echo "Set PGLITE_MODULE_PATH to the pinned PGlite 0.5.17 dist/index.js"; exit 2; }
    [ -n "$NODE" ] || { echo "Put Node.js 20+ on PATH first."; exit 2; }
    mkdir -p "$PERSIST/logs"; chmod 700 "$BASE" "$PERSIST" "$PERSIST/logs"
    env="<key>PATH</key><string>$(xml "$(dirname "$NODE")"):/usr/bin:/bin:/usr/sbin:/sbin</string><key>HOME</key><string>$(xml "$HOME")</string><key>PGLITE_MODULE_PATH</key><string>$(xml "$PGLITE")</string><key>MCCLUSTER_STAGING_PERSIST_DIR</key><string>$(xml "$PERSIST")</string><key>MCCLUSTER_STAGING_STATE_FILE</key><string>$(xml "$BASE/staging-state.json")</string>"
    plist org.mccluster.staging.core "$PERSIST/logs/core.log" "$env" "$NODE" scripts/owner-workspace-staging.mjs
    TB=${2:-}
    if [ -n "$TB" ]; then
      plist org.mccluster.staging.relay "$PERSIST/logs/relay.log" "<key>PATH</key><string>/usr/bin:/bin</string>" "$NODE" scripts/staging/tb-relay.mjs --listen "$TB:57641" --to 127.0.0.1:57640
      [ -d "$KIT" ] && plist org.mccluster.staging.kit "$PERSIST/logs/kit.log" "<key>PATH</key><string>/usr/bin:/bin</string>" /usr/bin/python3 -I -m http.server 8099 --bind "$TB" --directory "$KIT"
    fi
    echo "Installed. Status: $0 status" ;;
  uninstall)
    for l in core relay kit; do f="$AGENTS/org.mccluster.staging.$l.plist"; launchctl bootout "$DOMAIN" "$f" 2>/dev/null || true; rm -f "$f"; done
    echo "Services removed. Data kept in $PERSIST (delete it to reset staging)." ;;
  status)
    for l in core relay kit; do printf '%-34s ' "org.mccluster.staging.$l"; launchctl list | awk -v L="org.mccluster.staging.$l" '$3==L{print ($1=="-" ? "loaded, waiting to start (last exit " $2 ")" : "running, pid " $1); f=1} END{if(!f) print "not installed"}'; done ;;
  *) echo "Usage: $0 install [THUNDERBOLT_IPV4] | uninstall | status"; exit 2 ;;
esac
