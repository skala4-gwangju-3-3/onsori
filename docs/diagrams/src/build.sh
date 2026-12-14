#!/bin/zsh
# 온소리 구성도 5장(웹판 3 + 온디바이스 2)을 다시 만든다: spec 생성 → 그림(팀 구성도 키트의 diagram.sh) → 배치 검수.
# 사용: KIT=<구성도 키트 폴더(diagram.sh 가 있는 곳)> zsh docs/diagrams/src/build.sh
# 결과: docs/diagrams/{system,request,judge,ondevice-system,ondevice-flow}.{png,html}. 로고는 쓰지 않는다(근거표.md 끝 참고).
set -eu
HERE=${0:A:h}
OUT=${HERE:h}
KIT=${KIT:-}
[ -n "$KIT" ] && [ -f "$KIT/diagram.sh" ] || { echo "KIT 를 구성도 키트 폴더로 지정하세요 (diagram.sh 가 있는 곳)"; exit 1; }
LOG=$(mktemp); [ -n "$LOG" ] && [ -f "$LOG" ] || exit 1

python3 -I "$HERE/spec/make_specs.py" "$HERE/spec"
zsh "$KIT/diagram.sh" "$HERE/spec/system.architecture.json" architecture "$OUT" fn | tee -a "$LOG"
zsh "$KIT/diagram.sh" "$HERE/spec/request.sequence.json" sequence "$OUT" api 1.3 | tee -a "$LOG"
zsh "$KIT/diagram.sh" "$HERE/spec/judge.architecture.json" architecture "$OUT" quote | tee -a "$LOG"
zsh "$KIT/diagram.sh" "$HERE/spec/ondevice-system.architecture.json" architecture "$OUT" brain | tee -a "$LOG"
zsh "$KIT/diagram.sh" "$HERE/spec/ondevice-flow.architecture.json" architecture "$OUT" tox | tee -a "$LOG"

ok=$(grep -c '→ 문제 0건' "$LOG" || true)
rm -f "$LOG"
[ "$ok" = 5 ] && echo "배치 검수: 5장 모두 문제 0건" || { echo "배치 검수: 문제 0건은 $ok/5장"; exit 1; }
