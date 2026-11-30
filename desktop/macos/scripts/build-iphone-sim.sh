#!/bin/sh
# Builds "McCluster.app" for the iOS Simulator from the McClusterPhone target and installs and launches it.
# Uses an explicit Xcode (no global xcode-select change) and a separate DerivedData folder.
#   XCODE=/path/to/Xcode.app  (must match the installed simulator runtime)
#   SIM=<simulator UDID or name>   (optional; builds only when omitted)
set -eu
cd "$(dirname "$0")/.."
XCODE=${XCODE:-/Applications/Xcode.app}
export DEVELOPER_DIR="$XCODE/Contents/Developer"
DERIVED=${DERIVED:-$HOME/Developer/.mccluster-iphone-derived}
xcodebuild -scheme McClusterPhone -destination 'generic/platform=iOS Simulator' -derivedDataPath "$DERIVED" -configuration Debug -quiet build
BIN="$DERIVED/Build/Products/Debug-iphonesimulator/McClusterPhone"
[ -f "$BIN" ] || { echo "Executable not found at $BIN"; exit 1; }
APP="$DERIVED/McCluster.app"
rm -rf "$APP"; mkdir -p "$APP"
cp "$BIN" "$APP/McClusterPhone"
REV=$(git rev-parse --short HEAD 2>/dev/null || echo unknown)
cat > "$APP/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>org.mccluster.phone.staging</string>
<key>CFBundleName</key><string>McCluster</string>
<key>CFBundleDisplayName</key><string>McCluster</string>
<key>CFBundleExecutable</key><string>McClusterPhone</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>0.1.0</string>
<key>CFBundleVersion</key><string>$REV</string>
<key>CFBundleSupportedPlatforms</key><array><string>iPhoneSimulator</string></array>
<key>DTPlatformName</key><string>iphonesimulator</string>
<key>MinimumOSVersion</key><string>17.0</string>
<key>UIDeviceFamily</key><array><integer>1</integer><integer>2</integer></array>
<key>UILaunchScreen</key><dict/>
<key>UIApplicationSceneManifest</key><dict><key>UIApplicationSupportsMultipleScenes</key><true/></dict>
<key>UISupportedInterfaceOrientations</key><array><string>UIInterfaceOrientationPortrait</string></array>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
<key>LSRequiresIPhoneOS</key><true/>
</dict></plist>
PLIST
codesign --force --sign - --timestamp=none "$APP" >/dev/null
echo "Built $APP (source $REV)"
if [ -n "${SIM:-}" ]; then
  xcrun simctl boot "$SIM" 2>/dev/null || true
  xcrun simctl bootstatus "$SIM" -b >/dev/null
  xcrun simctl install "$SIM" "$APP"
  xcrun simctl launch "$SIM" org.mccluster.phone.staging
fi
