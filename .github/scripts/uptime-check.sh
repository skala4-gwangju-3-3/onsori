#!/usr/bin/env bash
# uptime.sh의 알림 판단·재전송 흐름을 네트워크 없이 모의 실행해 확인한다. 사용법: .github/scripts/uptime-check.sh
# 실행 한 번 = decide → (전송 결과를 가정) → finish. 워크플로의 캐시 저장·복원은 상태 폴더 하나가 캐시 하나라고 보고 흉내 낸다.
set -uo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
script="$here/uptime.sh"
workflow="$here/../workflows/uptime.yml"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

pass=0 fail=0 log=""

# run <상태 폴더 이름> <ok|fail> <전송 결과 sent|failed|nosecret> [force_notify] [시각]
# 결과: NOTIFY(이번 실행이 보내려는 알림), STATE(실행 뒤 상태 파일), CHANGED
run() {
  local dir="$work/$1" out="$work/out.$$" env="${2:-ok}" send="${3:-sent}" force="${4:-false}" now="${5:-1000}"
  : >"$out"
  STATE_DIR="$dir" RESULT="$env" FORCE_NOTIFY="$force" NOW_EPOCH="$now" OUT_FILE="$out" "$script" decide
  NOTIFY="$(sed -n 's/^NOTIFY=//p' "$out")"; BEFORE="$(sed -n 's/^BEFORE=//p' "$out")"
  FIRST_FAIL="$(sed -n 's/^FIRST_FAIL=//p' "$out")"; END_EPOCH="$(sed -n 's/^END_EPOCH=//p' "$out")"
  : >"$out"
  local sr="$send"
  case "$NOTIFY" in none | test) sr=none ;; esac
  STATE_DIR="$dir" SEND_RESULT="$sr" BEFORE="$BEFORE" OUT_FILE="$out" "$script" finish
  CHANGED="$(sed -n 's/^CHANGED=//p' "$out")"
  STATE="$(cat "$dir/state")"
  rm -f "$out"
}

# expect <사례> <실제> <기대>
expect() {
  if [ "$2" = "$3" ]; then pass=$((pass + 1)); log+="| $1 | $3 | $2 | 통과 |"$'\n'
  else fail=$((fail + 1)); log+="| $1 | $3 | $2 | **실패** |"$'\n'; fi
}

# 1. 기존 흐름: 정상 → 실패1 → 실패2(장애) → 실패3(없음) → 정상(복구) → 정상(없음)
seq=""
for r in ok fail fail fail ok ok; do run a "$r"; seq+="$NOTIFY "; done
expect "기존 흐름 정상→실패1→실패2→실패3→정상→정상" "$seq" "none none down none up none "
run a ok; expect "정상이 이어지면 저장하지 않음(CHANGED)" "$CHANGED" "false"

# 2. 수동 테스트(캐시 test)의 실패 1회 + 운영(캐시 prod)의 실패 1회 → 운영 알림 없음
run test fail; run prod fail
expect "수동 테스트 실패 1회 + 운영 실패 1회 → 운영 알림" "$NOTIFY" "none"
expect "그때 운영 상태" "${STATE%% *}:$(echo "$STATE" | cut -d' ' -f2)" "up:1"

# 3. 운영 장애 중 수동 테스트 성공 → 운영 복구 알림 없음, 운영 상태 down 유지
run prod fail; expect "운영 장애 알림" "$NOTIFY" "down"
run test ok; run test ok
expect "운영 장애 중 수동 테스트 성공 → 운영 상태" "$(cut -d' ' -f1 "$work/prod/state")" "down"
run prod fail; expect "수동 테스트 뒤 운영 실패 → 장애 중복 없음" "$NOTIFY" "none"
run prod ok; expect "운영이 정상이 되어야 복구" "$NOTIFY" "up"

# 4. 장애 알림 첫 전송 실패 → 다음 실행 재시도 성공 → 이후 중복 없음
run d fail; run d fail failed
expect "장애 알림 첫 전송 실패 → 미전송 표시" "$(echo "$STATE" | cut -d' ' -f4)" "down"
expect "미전송이라 저장 대상(CHANGED)" "$CHANGED" "true"
run d fail sent; expect "다음 실행(실패 3회째) 재시도" "$NOTIFY" "down"
expect "재시도 성공 → 미전송 해제" "$(echo "$STATE" | cut -d' ' -f4)" "none"
run d fail; expect "그 뒤 실패 4회째 중복 없음" "$NOTIFY" "none"
run d ok; expect "그 뒤 복구는 한 번" "$NOTIFY" "up"
run d ok; expect "복구 뒤 중복 없음" "$NOTIFY" "none"

# 5. 복구 알림 첫 전송 실패 → 다음 실행 재시도 성공 → 이후 중복 없음(장애 시간은 처음 값을 유지)
run u fail sent false 100; run u fail sent false 200
run u ok failed false 1000
expect "복구 알림 첫 전송 실패 → 미전송 표시" "$(echo "$STATE" | cut -d' ' -f4)" "up"
run u ok sent false 1900
expect "다음 실행 재시도" "$NOTIFY" "up"
expect "재시도의 장애 시작·끝은 처음 값" "$FIRST_FAIL $END_EPOCH" "100 1000"
expect "재시도 성공 → 미전송 해제" "$(echo "$STATE" | cut -d' ' -f4)" "none"
run u ok; expect "그 뒤 중복 없음" "$NOTIFY" "none"

# 6. 비밀값 없음 → 미전송이 남지 않음
run n fail; run n fail nosecret
expect "비밀값 없음, 장애 판정 → 미전송" "$(echo "$STATE" | cut -d' ' -f4)" "none"
run n fail; expect "다음 실행에 재시도하지 않음" "$NOTIFY" "none"
run n ok nosecret; expect "복구는 상태로만 판정" "$NOTIFY" "up"
expect "비밀값 없음, 복구 판정 → 미전송" "$(echo "$STATE" | cut -d' ' -f4)" "none"

# 7. 미전송 조합
run c fail; run c fail failed; run c ok sent
expect "장애 알림이 못 간 채 복구 → 복구 하나만" "$NOTIFY" "up"
run e fail; run e fail sent; run e ok failed; run e fail
expect "복구 알림 미전송 중 실패 1회 → 복구 재시도" "$NOTIFY" "up"
run e fail sent; expect "미전송 복구 뒤 새 장애 2회째 → 장애만" "$NOTIFY" "down"
expect "장애 전송 성공 뒤 미전송 없음" "$(echo "$STATE" | cut -d' ' -f4)" "none"

# 7b. 판정 결과가 없으면(skip) 미전송을 지우지 않고, 재전송 복구 문구는 이번 확인이 실패임을 밝힌다
run s fail; run s fail failed
STATE_DIR="$work/s" SEND_RESULT=skip BEFORE="" OUT_FILE="$work/o" "$script" finish
expect "판정 결과 없음(skip)이면 미전송 유지" "$(cut -d' ' -f4 "$work/s/state")" "down"
m="$(NOTIFY=up FAILS=1 FIRST_FAIL=100 END_EPOCH=1000 NOW_EPOCH=5000 "$script" message)"
case "$m" in *"모두 정상"*) ok=정상문구 ;; *"실패 1회째"*) ok=재전송문구 ;; *) ok=기타 ;; esac
expect "복구 재전송 중 이번 확인 실패면 정상이라 쓰지 않음" "$ok" "재전송문구"

# 8. 테스트 알림은 실제 알림이 없을 때만, 미전송으로 남지 않음
run t ok failed true; expect "force_notify 테스트 알림" "$NOTIFY" "test"
expect "테스트 알림은 미전송으로 남지 않음" "$(echo "$STATE" | cut -d' ' -f4)" "none"

# 9. 워크플로: 예약은 prod, 수동은 test 접두어, 두 접두어가 서로의 접두어가 아님
yml="$(cat "$workflow")"
case "$yml" in *"'uptime-prod'"*"'uptime-test'"*) ok=ok ;; *) ok=no ;; esac
expect "워크플로 캐시 접두어 prod/test" "$ok" "ok"
case "$yml" in *"uptime-state-"*) ok=남음 ;; *) ok=없음 ;; esac
expect "공통 접두어 uptime-state- 제거" "$ok" "없음"

printf '| 사례 | 기대 | 실제 | 결과 |\n|---|---|---|---|\n%s\n통과 %s, 실패 %s\n' "$log" "$pass" "$fail"
[ "$fail" -eq 0 ]
