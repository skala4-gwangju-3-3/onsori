#!/bin/sh
# Regenerates every app icon (iOS asset catalog, macOS AppIcon.icns, Android mipmaps) from public/icon-512.png.
# macOS built-ins only (sips, iconutil). public/logo.png is 83x96, not a larger icon, so 512 is upscaled to 1024.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
src="$here/../public/icon-512.png"
[ -f "$src" ] || { echo "make_icons.sh: missing $src" >&2; exit 1; }
tmp=$(mktemp -d -t onsori-icons)
case "$tmp" in
  */onsori-icons.*) ;;
  *) echo "make_icons.sh: unexpected temp dir '$tmp'" >&2; exit 1 ;;
esac
trap 'rm -rf "$tmp"' EXIT

# a JPEG round trip drops the alpha channel onto white; App Store icons must have none
sips -z 1024 1024 "$src" --out "$tmp/big.png" >/dev/null
sips -s format jpeg -s formatOptions best "$tmp/big.png" --out "$tmp/flat.jpg" >/dev/null
sips -s format png "$tmp/flat.jpg" --out "$tmp/master.png" >/dev/null

resize() { sips -z "$1" "$1" "$tmp/master.png" --out "$2" >/dev/null; }

ios="$here/apple/iOS/Assets.xcassets"
mkdir -p "$ios/AppIcon.appiconset"
cp "$tmp/master.png" "$ios/AppIcon.appiconset/AppIcon.png"
cat > "$ios/Contents.json" <<'JSON'
{ "info" : { "author" : "xcode", "version" : 1 } }
JSON
# Xcode 16+ single-size format: one 1024 image, Xcode derives the rest
cat > "$ios/AppIcon.appiconset/Contents.json" <<'JSON'
{
  "images" : [
    { "filename" : "AppIcon.png", "idiom" : "universal", "platform" : "ios", "size" : "1024x1024" }
  ],
  "info" : { "author" : "xcode", "version" : 1 }
}
JSON

set_dir="$tmp/AppIcon.iconset"
mkdir "$set_dir"
for s in 16 32 128 256 512; do
  resize "$s" "$set_dir/icon_${s}x${s}.png"
  resize $((s * 2)) "$set_dir/icon_${s}x${s}@2x.png"
done
iconutil -c icns "$set_dir" -o "$here/apple/macOS/AppIcon.icns"

res="$here/android/src/main/res"
for d in mdpi:48 hdpi:72 xhdpi:96 xxhdpi:144 xxxhdpi:192; do
  mkdir -p "$res/mipmap-${d%:*}"
  resize "${d#*:}" "$res/mipmap-${d%:*}/icon.png"
done
