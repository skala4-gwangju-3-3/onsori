#!/bin/sh
# Builds ondevice/apple/build/온소리.app with the Command Line Tools' swiftc only (no Xcode). Needs macOS 26 on Apple silicon.
set -eu
apple=$(cd "$(dirname "$0")/.." && pwd)
app="$apple/build/온소리.app"
case "$app" in
  */ondevice/apple/build/온소리.app) ;;
  *) echo "build_mac.sh: unexpected app path '$app'" >&2; exit 1 ;;
esac
rm -rf "$app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp "$apple/macOS/Info.plist" "$app/Contents/Info.plist"
cp "$apple/macOS/AppIcon.icns" "$app/Contents/Resources/AppIcon.icns" # Info.plist CFBundleIconFile names it
sh "$apple/stage_web.sh" "$app/Contents/Resources/web"
swiftc -O -swift-version 5 -target arm64-apple-macos26.0 -o "$app/Contents/MacOS/Onsori" "$apple"/Shared/*.swift "$apple"/macOS/*.swift
codesign --force --sign - "$app" 2>/dev/null # ad hoc: enough to run on this Mac
echo "$app"
