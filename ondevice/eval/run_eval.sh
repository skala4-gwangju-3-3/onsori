#!/bin/sh
# Measure everything on this Mac: Apple Vision OCR + on-device Foundation Models (cost 0, no network, no real AI call).
# Usage: EVAL_OUT=/path/to/results sh run_eval.sh [--reuse]   (--reuse: keep OCR and model answers, only re-score)
# Needs: macOS 26 + Apple Intelligence on, swiftc (Command Line Tools), Node 22, python3. Exit code != 0 when a pass criterion is missed.
set -u
cd "$(dirname "$0")"
export DEVELOPER_DIR="${DEVELOPER_DIR:-/Library/Developer/CommandLineTools}" # Xcode's license gate blocks swiftc until accepted
export EVAL_OUT="${EVAL_OUT:-$PWD/out}"; export EVAL_BIN="${EVAL_BIN:-$EVAL_OUT/bin}"
R=${1:-}; S=/Users/shinjuyong/onsori-work
SRC52="$S/track-v2/spike_ondevice/src_v1/* $S/track-uiux/audit/robust/testset/*.png $S/track-uiux/audit/robust/testset/*.jpg"
mkdir -p "$EVAL_OUT" "$EVAL_BIN"
if [ "$R" != "--reuse" ]; then
  swiftc -O fm/main.swift ../apple/Shared/Model.swift -o "$EVAL_BIN/fm" || exit 1
  swiftc -O ocr_corners.swift -o "$EVAL_BIN/ocr_corners" || exit 1
  swiftc -O doc_ocr.swift -o "$EVAL_BIN/doc_ocr" || exit 1
  # OCR once per set; both conditions read it (Android = same lines without the table rows)
  "$EVAL_BIN/ocr_corners" "$EVAL_OUT/ocr_52.json" $SRC52 && "$EVAL_BIN/doc_ocr" "$EVAL_OUT/rows_52.json" $SRC52
  "$EVAL_BIN/ocr_corners" "$EVAL_OUT/ocr_hard.json" sets/hard/*.png && "$EVAL_BIN/doc_ocr" "$EVAL_OUT/rows_hard.json" sets/hard/*.png
  "$EVAL_BIN/ocr_corners" "$EVAL_OUT/ocr_smish.json" sets/smish/*.png && "$EVAL_BIN/doc_ocr" "$EVAL_OUT/rows_smish.json" sets/smish/*.png
fi
for s in 52 hard smish; do node eval_choice.mjs $s $R && node eval_choice.mjs $s --android $R; done
[ "$R" = "--reuse" ] || node hard_cases.mjs > "$EVAL_OUT/hard_cases.txt"
python3 score_choice.py | tee "$EVAL_OUT/score.txt"; A=$?
python3 score_choice.py --android | tee "$EVAL_OUT/score_android.txt"; B=$?
[ $A -eq 0 ] && [ $B -eq 0 ]
