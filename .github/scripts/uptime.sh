#!/usr/bin/env bash
# 운영 사이트 확인과 알림 판단. 사용법: uptime.sh check | decide | message
# check  : BASE_URL의 첫 화면과 /api/analyze를 확인한다. 결과를 OUT_FILE에 RESULT=ok|fail, HOME_TEXT=..., API_TEXT=... 로 쓴다.
# decide : STATE_DIR/state(상태, 연속 실패 횟수, 처음 실패 시각)와 RESULT, FORCE_NOTIFY로 알림 종류를 정하고 상태를 갱신한다.
#          NOTIFY=down|up|test|none, STATUS, FAILS, CHANGED, FIRST_FAIL(처음 실패 epoch 초)을 OUT_FILE에 쓴다.
# message: NOTIFY와 확인 결과로 디스코드 알림 본문을 출력한다.
set -uo pipefail

OUT_FILE="${OUT_FILE:-/dev/stdout}"
STATE_DIR="${STATE_DIR:-.uptime-state}"
NOW_EPOCH="${NOW_EPOCH:-$(date +%s)}"

# curl 한 번. "상태코드 curl종료코드"를 출력한다. 접속 실패는 상태 코드 000.
fetch() {
  local code rc=0
  code="$(curl -s -o /dev/null -D "$2" -w '%{http_code}' --max-time 15 "$1" 2>/dev/null)" || rc=$?
  echo "${code:-000} $rc"
}

# 확인 한 번. 결과 문구를 HOME_TEXT, API_TEXT에 담고 둘 다 정상이면 0.
check_once() {
  local base="${BASE_URL%/}" hdr code rc ok=0
  hdr="$(mktemp)"
  read -r code rc < <(fetch "$base/" "$hdr")
  if [ "$code" = "000" ]; then
    HOME_TEXT="$([ "$rc" = "28" ] && echo '연결 시간 초과' || echo '연결 실패')"; ok=1
  elif [ "$code" != "200" ]; then
    HOME_TEXT="실패 ($code)"; ok=1
  elif ! grep -qi '^content-security-policy:' "$hdr"; then
    HOME_TEXT="보안 헤더 없음"; ok=1
  else
    HOME_TEXT="정상 (200)"
  fi
  read -r code rc < <(fetch "$base/api/analyze" "$hdr")
  if [ "$code" = "405" ]; then
    API_TEXT="정상 (405)"
  elif [ "$code" = "000" ]; then
    API_TEXT="$([ "$rc" = "28" ] && echo '연결 시간 초과' || echo '연결 실패')"; ok=1
  else
    API_TEXT="실패 ($code, 기대값 405)"; ok=1
  fi
  rm -f "$hdr"
  return "$ok"
}

cmd_check() {
  local result=ok
  if ! check_once; then
    sleep "${RETRY_WAIT:-10}"
    check_once || result=fail
  fi
  printf 'RESULT=%s\nHOME_TEXT=%s\nAPI_TEXT=%s\n' "$result" "$HOME_TEXT" "$API_TEXT" >>"$OUT_FILE"
  if [ "$result" = fail ]; then
    echo "확인 실패: 첫 화면 $HOME_TEXT / 서버 함수 $API_TEXT" >&2
    return 1
  fi
}

cmd_decide() {
  local file="$STATE_DIR/state" prev="up" fails=0 first=0 notify="none" changed="false" before
  mkdir -p "$STATE_DIR"
  if [ -f "$file" ]; then
    read -r prev fails first <"$file" || true
    case "$prev" in up | down) ;; *) prev=up ;; esac
    case "$fails" in '' | *[!0-9]*) fails=0 ;; esac
    case "$first" in '' | *[!0-9]*) first=0 ;; esac
  fi
  before="$prev $fails $first"
  local first_out="$first"
  if [ "${RESULT:-}" = "ok" ]; then
    [ "$prev" = "down" ] && notify="up"
    prev="up"
    fails=0
    first=0
  else
    fails=$((fails + 1))
    [ "$fails" -eq 1 ] && first="$NOW_EPOCH"
    first_out="$first"
    if [ "$fails" -ge 2 ]; then prev="down"; fi
    [ "$fails" -eq 2 ] && notify="down"
  fi
  # 테스트 알림은 실제 알림이 없을 때만 대신 보낸다.
  if [ "${FORCE_NOTIFY:-false}" = "true" ] && [ "$notify" = "none" ]; then notify="test"; fi
  # 상태가 바뀔 때만 저장한다(워크플로가 CHANGED=true일 때만 캐시에 올린다). 복원이 안 되면 "up 0 0"으로 시작한다.
  [ "$prev $fails $first" != "$before" ] && changed="true"
  echo "$prev $fails $first" >"$file"
  printf 'NOTIFY=%s\nSTATUS=%s\nFAILS=%s\nCHANGED=%s\nFIRST_FAIL=%s\n' "$notify" "$prev" "$fails" "$changed" "$first_out" >>"$OUT_FILE"
}

kst() { TZ=Asia/Seoul date -d "@$1" "+$2"; }

cmd_message() {
  local home="${HOME_TEXT:-?}" api="${API_TEXT:-?}" run="${RUN_URL:-}" first="${FIRST_FAIL:-0}" base="${BASE_URL:-}"; base="${base%/}"
  local start end mins
  case "${NOTIFY:-}" in
    down)
      printf '🔴 **온소리 운영 사이트 응답 없음**\n- 첫 화면: %s\n- 서버 함수: %s\n- 처음 실패: %s · 연속 %s회\n- 확인 주소: %s\n- 실행 기록: %s\n' \
        "$home" "$api" "$(kst "$first" '%m-%d %H:%M')" "${FAILS:-2}" "$base" "$run"
      ;;
    up)
      start="$(kst "$first" '%m-%d %H:%M')"
      if [ "$(kst "$first" '%m-%d')" = "$(kst "$NOW_EPOCH" '%m-%d')" ]; then end="$(kst "$NOW_EPOCH" '%H:%M')"; else end="$(kst "$NOW_EPOCH" '%m-%d %H:%M')"; fi
      mins=$(((NOW_EPOCH - first + 30) / 60))
      printf '🟢 **온소리 운영 사이트 복구**\n- 첫 화면·서버 함수 모두 정상\n- 장애 시간: %s ~ %s (약 %s분)\n- 실행 기록: %s\n' "$start" "$end" "$mins" "$run"
      ;;
    test)
      printf '🧪 **온소리 감시 테스트 알림** (수동 실행, 실제 장애 아님)\n- 첫 화면: %s\n- 서버 함수: %s\n- 확인 주소: %s\n' "$home" "$api" "$base"
      ;;
    *) return 1 ;;
  esac
}

case "${1:-}" in
  check) cmd_check ;;
  decide) cmd_decide ;;
  message) cmd_message ;;
  *) echo "usage: uptime.sh check|decide|message" >&2; exit 2 ;;
esac
