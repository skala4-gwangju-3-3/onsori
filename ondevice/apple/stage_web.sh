#!/bin/sh
# Copies what the app serves at onsori://app/ into <dest>: public/ at the top, the on-device brain and bridge under _od/.
# Used by macOS/build_mac.sh and by the iPhone target's build phase (iOS/project.yml).
set -eu
dest=${1:-}
case "$dest" in
  *.app/web|*/Contents/Resources/web) ;;
  *) echo "stage_web.sh: destination must be <app>/web or <app>/Contents/Resources/web (got '$dest')" >&2; exit 1 ;;
esac
repo=$(cd "$(dirname "$0")/../.." && pwd)
[ -f "$repo/public/index.html" ] || { echo "stage_web.sh: public/ not found under $repo" >&2; exit 1; }
rm -rf "$dest" # stale files from an earlier build must not be served
mkdir -p "$dest/_od/api"
rsync -a --exclude '.*' "$repo/public/" "$dest/" # no dotfiles (tool state) in the app
cp "$repo/ondevice/pipeline.js" "$repo/ondevice/scam_rules.json" "$repo/ondevice/bridge.js" "$dest/_od/"
cp "$repo/api/analyze.js" "$dest/_od/api/"
