#!/usr/bin/env bash
# 운영 사이트 확인과 알림 판단. 사용법: uptime.sh check | decide | message
# check  : BASE_URL의 첫 화면과 /api/analyze를 확인한다. 결과를 OUT_FILE에 RESULT=ok|fail, HOME_TEXT=..., API_TEXT=... 로 쓴다.
# decide : STATE_DIR/state(상태, 연속 실패 횟수, 처음 실패 시각, 미전송 알림)와 RESULT, FORCE_NOTIFY로 알림 종류를 정하고 상태를 갱신한다.
#          미전송 알림(pending)이 있으면 이번 판정과 합쳐 다시 보낸다. 장애 중 정상으로 돌아오면 복구 하나만 보낸다.
#          NOTIFY=down|up|test|none, STATUS, FAILS, BEFORE(실행 전 상태), FIRST_FAIL(처음 실패 epoch 초), END_EPOCH(복구 시각)를 OUT_FILE에 쓴다.
# finish : 알림 단계 뒤에 SEND_RESULT=sent|failed|nosecret|none|skip으로 미전송 표시를 정리하고(failed·skip이면 남김) CHANGED를 OUT_FILE에 쓴다.
# message: NOTIFY와 확인 결과로 디스코드 알림 본문을 출력한다. 수동 실행(TEST_RUN=true 또는 FORCE_NOTIFY=true)이면 장애·복구 제목에 [테스트]를 붙인다.
# judge  : 점검 결과 파일(CHECK_ENV)에 RESULT=ok|fail이 있으면 decide를 돌려 결과를 OUT_FILE에 쓰고, 없으면 경고만 남기고 건너뛴다.
# send   : message를 ALERT_WEBHOOK_URL로 보내고 결과(sent|failed|nosecret|none|skip)를 한 줄로 출력한다. 응답 코드가 2xx일 때만 sent다.
set -uo pipefail

OUT_FILE="${OUT_FILE:-/dev/stdout}"
STATE_DIR="${STATE_DIR:-.uptime-state}"
NOW_EPOCH="${NOW_EPOCH:-$(date +%s)}"

# curl 한 번. "상태코드 curl종료코드"를 출력한다. 접속 실패는 상태 코드 000.
fetch() {
  local code rc=0
  code="$(curl -s -o /dev/null -D "$2" -w '%{http_code}' --max-time "${CURL_MAX_TIME:-15}" "$1" 2>/dev/null)" || rc=$?
  # 헤더 뒤 본문이 끊기거나 시간 초과로 curl이 실패하면 상태 코드가 200·405로 남아도 정상으로 보지 않는다.
  if [ "$rc" -ne 0 ]; then code=000; fi
  echo "${code:-000} $rc"
}

# curl 종료값으로 실패 종류 문구를 정한다. 28은 시간 초과, 그 밖은 연결 실패(응답이 중간에 끊긴 경우 포함).
conn_text() { if [ "$1" = "28" ]; then echo '연결 시간 초과'; else echo '연결 실패'; fi; }

# 확인 한 번. 결과 문구를 HOME_TEXT, API_TEXT에 담고 둘 다 정상이면 0.
check_once() {
  local base="${BASE_URL%/}" hdr code rc ok=0
  hdr="$(mktemp)"
  read -r code rc < <(fetch "$base/" "$hdr")
  if [ "$code" = "000" ]; then
    HOME_TEXT="$(conn_text "$rc")"; ok=1
    echo "확인 중 첫 화면: curl 종료값 $rc, $HOME_TEXT" >&2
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
    API_TEXT="$(conn_text "$rc")"; ok=1
    echo "확인 중 서버 함수: curl 종료값 $rc, $API_TEXT" >&2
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

# 상태 파일 한 줄: 상태(up|down) 연속실패횟수 처음실패epoch 미전송알림(none|down|up) 미전송복구의장애시작 미전송복구의끝
read_state() {
  local file="$STATE_DIR/state"
  prev=up fails=0 first=0 pending=none pstart=0 pend=0
  if [ -f "$file" ]; then
    read -r prev fails first pending pstart pend <"$file" || true
    case "$prev" in up | down) ;; *) prev=up ;; esac
    case "$pending" in down | up) ;; *) pending=none ;; esac
    case "$fails" in '' | *[!0-9]*) fails=0 ;; esac
    case "$first" in '' | *[!0-9]*) first=0 ;; esac
    case "$pstart" in '' | *[!0-9]*) pstart=0 ;; esac
    case "$pend" in '' | *[!0-9]*) pend=0 ;; esac
  fi
}

cmd_decide() {
  local prev fails first pending pstart pend notify="none" before first_out end_out
  mkdir -p "$STATE_DIR"
  read_state
  before="$prev $fails $first $pending $pstart $pend"
  first_out="$first"
  end_out="$NOW_EPOCH"
  if [ "${RESULT:-}" = "ok" ]; then
    if [ "$prev" = "down" ]; then
      # 장애 알림이 못 갔더라도 복구 알림 하나에 장애 시간을 담아 보낸다.
      notify="up"; pending="up"; pstart="$first"; pend="$NOW_EPOCH"
    elif [ "$pending" = "up" ]; then
      notify="up"
    fi
    [ "$notify" = "up" ] && { first_out="$pstart"; end_out="$pend"; }
    prev="up"
    fails=0
    first=0
  else
    fails=$((fails + 1))
    [ "$fails" -eq 1 ] && first="$NOW_EPOCH"
    first_out="$first"
    if [ "$fails" -ge 2 ]; then prev="down"; fi
    if [ "$fails" -eq 2 ]; then
      # 새 장애가 이전의 미전송 복구보다 최신이므로 장애만 보낸다.
      notify="down"; pending="down"; pstart=0; pend=0
    elif [ "$pending" = "down" ]; then
      notify="down"
    elif [ "$pending" = "up" ]; then
      notify="up"; first_out="$pstart"; end_out="$pend"
    fi
  fi
  # 테스트 알림은 실제 알림이 없을 때만 대신 보낸다. 다시 보내지 않으므로 미전송으로 남기지 않는다.
  if [ "${FORCE_NOTIFY:-false}" = "true" ] && [ "$notify" = "none" ]; then notify="test"; fi
  echo "$prev $fails $first $pending $pstart $pend" >"$STATE_DIR/state"
  printf 'NOTIFY=%s\nSTATUS=%s\nFAILS=%s\nBEFORE=%s\nFIRST_FAIL=%s\nEND_EPOCH=%s\n' "$notify" "$prev" "$fails" "$before" "$first_out" "$end_out" >>"$OUT_FILE"
}

# 알림 단계가 끝난 뒤 호출한다. SEND_RESULT=sent|failed|nosecret|none|skip.
# 전송에 실패(failed)했거나 판정 결과가 없을 때(skip)만 미전송 알림을 남겨 다음 실행이 다시 보내게 한다.
# 비밀값이 없으면(nosecret) 남기지 않는다. 최종 상태가 실행 전(BEFORE)과 다를 때만 CHANGED=true.
cmd_finish() {
  local prev fails first pending pstart pend now
  if [ ! -f "$STATE_DIR/state" ]; then printf 'CHANGED=false\n' >>"$OUT_FILE"; return 0; fi
  read_state
  case "${SEND_RESULT:-none}" in
    failed | skip) ;;
    *) pending=none; pstart=0; pend=0 ;;
  esac
  now="$prev $fails $first $pending $pstart $pend"
  echo "$now" >"$STATE_DIR/state"
  if [ "$now" != "${BEFORE:-}" ]; then printf 'CHANGED=true\n' >>"$OUT_FILE"; else printf 'CHANGED=false\n' >>"$OUT_FILE"; fi
}

kst() { TZ=Asia/Seoul date -d "@$1" "+$2"; }

# JSON 문자열 안에 넣을 수 있게 이스케이프한다(jq 없이).
json_str() {
  local t="$1"
  t="${t//\\/\\\\}"; t="${t//\"/\\\"}"; t="${t//$'\n'/\\n}"; t="${t//$'\r'/}"; t="${t//$'\t'/\\t}"
  printf '%s' "$t"
}

cmd_message() {
  local tag=""
  if [ "${TEST_RUN:-false}" = "true" ] || [ "${FORCE_NOTIFY:-false}" = "true" ]; then tag="[테스트] "; fi
  local home="${HOME_TEXT:-?}" api="${API_TEXT:-?}" run="${RUN_URL:-}" first="${FIRST_FAIL:-0}" base="${BASE_URL:-}"; base="${base%/}"
  local end_epoch="${END_EPOCH:-$NOW_EPOCH}" start end mins
  case "${NOTIFY:-}" in
    down)
      printf '🔴 **%s온소리 운영 사이트 응답 없음**\n- 첫 화면: %s\n- 서버 함수: %s\n- 처음 실패: %s · 연속 %s회\n- 확인 주소: %s\n- 실행 기록: %s\n' \
        "$tag" "$home" "$api" "$(kst "$first" '%m-%d %H:%M')" "${FAILS:-2}" "$base" "$run"
      ;;
    up)
      start="$(kst "$first" '%m-%d %H:%M')"
      if [ "$(kst "$first" '%m-%d')" = "$(kst "$end_epoch" '%m-%d')" ]; then end="$(kst "$end_epoch" '%H:%M')"; else end="$(kst "$end_epoch" '%m-%d %H:%M')"; fi
      mins=$(((end_epoch - first + 30) / 60))
      state_line='첫 화면·서버 함수 모두 정상'
      # 복구 알림을 다시 보내는 실행에서 이번 확인이 실패면 지금은 정상이 아니라고 밝힌다.
      [ "${FAILS:-0}" != "0" ] && state_line="이전 복구 알림을 다시 보냅니다(이번 확인은 실패 ${FAILS}회째)"
      printf '🟢 **%s온소리 운영 사이트 복구**\n- %s\n- 장애 시간: %s ~ %s (약 %s분)\n- 실행 기록: %s\n' "$tag" "$state_line" "$start" "$end" "$mins" "$run"
      ;;
    test)
      printf '🧪 **온소리 감시 테스트 알림** (수동 실행, 실제 장애 아님)\n- 첫 화면: %s\n- 서버 함수: %s\n- 확인 주소: %s\n' "$home" "$api" "$base"
      ;;
    *) return 1 ;;
  esac
}

# 점검 결과 파일(CHECK_ENV)에 RESULT=ok|fail이 있을 때만 판정한다. 없으면(점검이 끝나지 않음) 경고만 남기고
# 아무것도 쓰지 않아 기존 상태와 미전송 기록을 그대로 둔다. 있으면 점검 결과와 판정 결과를 OUT_FILE에 이어 쓴다.
cmd_judge() {
  local env="${CHECK_ENV:-}" result tmp
  result="$(sed -n 's/^RESULT=\(ok\|fail\)$/\1/p' "$env" 2>/dev/null | tail -n 1)"
  if [ -z "$result" ]; then
    echo "::warning::점검이 끝나지 않아(RESULT 없음) 판정을 건너뜁니다. 기존 상태와 미전송 기록은 그대로 둡니다." >&2
    return 0
  fi
  tmp="$(mktemp)"
  RESULT="$result" OUT_FILE="$tmp" cmd_decide
  cat "$env" >>"$OUT_FILE"
  grep -q '^HOME_TEXT=' "$env" || echo 'HOME_TEXT=확인하지 못함' >>"$OUT_FILE"
  grep -q '^API_TEXT=' "$env" || echo 'API_TEXT=확인하지 못함' >>"$OUT_FILE"
  cat "$tmp" >>"$OUT_FILE"
  rm -f "$tmp"
}

cmd_send() {
  local msg payload code
  if [ -z "${NOTIFY:-}" ]; then echo skip; return 0; fi
  if [ "$NOTIFY" = "none" ]; then echo none; return 0; fi
  if [ -z "${ALERT_WEBHOOK_URL:-}" ]; then
    echo "::warning::ALERT_WEBHOOK_URL 비밀값이 없어 알림을 보내지 않았습니다." >&2
    echo nosecret
    return 0
  fi
  if ! msg="$(cmd_message)"; then
    echo "::warning::알림 본문을 만들지 못했습니다. 다음 실행에서 다시 보냅니다." >&2
    echo failed
    return 0
  fi
  payload="{\"content\":\"$(json_str "$msg")\"}"
  # 주소가 로그에 남지 않도록 -s로 출력을 숨기고 오류도 버린다. 리다이렉트는 따라가지 않으며 2xx만 성공으로 본다.
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 -H 'Content-Type: application/json' --data-binary "$payload" "$ALERT_WEBHOOK_URL" 2>/dev/null)" || code=000
  case "$code" in
    2??) echo sent ;;
    *)
      echo "::warning::디스코드 알림 전송에 실패했습니다(응답 코드 ${code:-000}). 다음 실행에서 다시 보냅니다." >&2
      echo failed
      ;;
  esac
}

case "${1:-}" in
  check) cmd_check ;;
  decide) cmd_decide ;;
  finish) cmd_finish ;;
  message) cmd_message ;;
  send) cmd_send ;;
  judge) cmd_judge ;;
  *) echo "usage: uptime.sh check|decide|judge|finish|message|send" >&2; exit 2 ;;
esac
