#!/bin/sh
# Mac self-check of the Apple shell: builds 온소리.app, then runs the 5 samples through the app's window with a local
# listener standing in for "outside". No internet is used. Window snapshots go to <out dir> (default build/check-out).
# Needs macOS 26 with Apple Intelligence on for the model path (without it the samples still read, with rules only).
set -eu
apple=$(cd "$(dirname "$0")" && pwd)
out=${1:-"$apple/build/check-out"}
sh "$apple/macOS/build_mac.sh" >/dev/null
web="$apple/build/온소리.app/Contents/Resources/web"
# the check driver links the app's own sources; the Info.plist gives WebKit a bundle identity
swiftc -O -swift-version 5 -target arm64-apple-macos26.0 -o "$apple/build/check" "$apple"/Shared/*.swift "$apple/macOS/Window.swift" "$apple/check/main.swift" \
  -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __info_plist -Xlinker "$apple/macOS/Info.plist"
mkdir -p "$out"

sinkdir=$(mktemp -d)
cp "$apple/../../public/icon-32.png" "$sinkdir/img.png" # a real image: a leaked <img> loads instead of failing on a 404
port=$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')
python3 -u -m http.server "$port" --bind 127.0.0.1 --directory "$sinkdir" >/dev/null 2>"$out/sink.log" &
sink=$!
trap 'kill "$sink" 2>/dev/null; wait "$sink" 2>/dev/null || true; rm -f "$sinkdir/img.png"; rmdir "$sinkdir" 2>/dev/null || true' EXIT
sleep 0.5

status=0
app="$apple/build/온소리.app"
if [ -f "$app/Contents/Resources/AppIcon.icns" ] && [ "$(plutil -extract CFBundleIconFile raw "$app/Contents/Info.plist")" = AppIcon ]; then echo "PASS 앱 아이콘(AppIcon.icns + CFBundleIconFile)이 앱에 들어 있음"; else echo "FAIL 앱 아이콘 배선이 빠졌음"; status=1; fi
"$apple/build/check" "$web" "$out" "$port" "$apple"/../../public/samples/*.png || status=1
hits=$(grep -c 'HTTP/1' "$out/sink.log" || true)
if [ "$hits" = 0 ]; then echo "PASS ② 밖(127.0.0.1 시험 수신기)에 닿은 요청 0건"; else echo "FAIL ② 밖에 닿은 요청 ${hits}건"; status=1; fi
exit $status
