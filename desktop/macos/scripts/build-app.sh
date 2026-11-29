#!/bin/sh
# Builds "McCluster Staging.app" with the macOS Command Line Tools (no Xcode) into .build/.
# The app is ad-hoc signed for this Mac only; it is not notarized or distributable.
set -eu
cd "$(dirname "$0")/.."
swift build -c release --product McClusterStaging
BIN="$(swift build -c release --product McClusterStaging --show-bin-path)/McClusterStaging"
APP=".build/McCluster Staging.app"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$BIN" "$APP/Contents/MacOS/McClusterStaging"
REV="$(git rev-parse --short HEAD 2>/dev/null || echo unknown)"
cat > "$APP/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>McCluster Staging</string>
<key>CFBundleDisplayName</key><string>McCluster Staging</string>
<key>CFBundleIdentifier</key><string>org.mccluster.mac.staging</string>
<key>CFBundleExecutable</key><string>McClusterStaging</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>0.1.0</string>
<key>CFBundleVersion</key><string>$REV</string>
<key>LSMinimumSystemVersion</key><string>14.0</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
PLIST
codesign --force --sign - --timestamp=none "$APP"
codesign --verify --strict "$APP"
echo "Built $(pwd)/$APP (source $REV)"
