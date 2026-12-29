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

expect "워크플로 동시 실행 그룹 분리(예약 prod, 수동 test)" "$(grep -c "group: uptime-\${{ github.event_name == 'schedule' && 'prod' || 'test' }}" "$workflow")" "1"
expect "워크플로가 수동 실행에 TEST_RUN을 넘김" "$(grep -c "TEST_RUN: \${{ github.event_name != 'schedule'" "$workflow")" "1"

# 10. 수동 실행의 장애·복구 알림 제목에 [테스트]가 붙고 운영 제목과 구분된다
msg() { NOTIFY="$1" TEST_RUN="${2:-false}" FORCE_NOTIFY="${3:-false}" FIRST_FAIL=100 END_EPOCH=1000 NOW_EPOCH=1000 FAILS=2 "$script" message | head -n 1; }
expect "운영 장애 제목에 [테스트] 없음" "$(msg down)" "🔴 **온소리 운영 사이트 응답 없음**"
expect "운영 복구 제목에 [테스트] 없음" "$(msg up)" "🟢 **온소리 운영 사이트 복구**"
expect "수동 실행(TEST_RUN) 장애 제목" "$(msg down true)" "🔴 **[테스트] 온소리 운영 사이트 응답 없음**"
expect "수동 실행(TEST_RUN) 복구 제목" "$(msg up true)" "🟢 **[테스트] 온소리 운영 사이트 복구**"
expect "force_notify 장애 제목" "$(msg down false true)" "🔴 **[테스트] 온소리 운영 사이트 응답 없음**"
# 수동 실행 상태에 실패를 연속 두 번 넣으면 down 판정이 나오지만 제목은 테스트다
run m fail true; run m fail true
expect "수동 실행 실패 2회 → 판정은 장애" "$NOTIFY" "down"
expect "그 알림 제목은 [테스트]" "$(msg "$NOTIFY" false true)" "🔴 **[테스트] 온소리 운영 사이트 응답 없음**"

# 11. 웹훅 응답 코드: 로컬 가짜 웹훅(실제 디스코드 전송 없음). 2xx만 sent, 302(따라가지 않음)·429·5xx·연결 실패는 failed
if command -v node >/dev/null 2>&1; then
  node -e '
    const http = require("http"), fs = require("fs");
    const log = process.argv[1];
    http.createServer((req, res) => {
      let body = ""; req.on("data", (c) => (body += c)); req.on("end", () => {
        fs.appendFileSync(log, req.url + " " + body + "\n");
        const code = Number(req.url.slice(1)) || 204;
        res.writeHead(code, code === 302 ? { Location: "/204" } : {}); res.end();
      });
    }).listen(0, "127.0.0.1", function () { fs.writeFileSync(process.argv[2], String(this.address().port)); });
  ' "$work/hook.log" "$work/hook.port" &
  hook_pid=$!
  trap 'kill "$hook_pid" 2>/dev/null; rm -rf "$work"' EXIT
  for _ in $(seq 1 50); do [ -s "$work/hook.port" ] && break; sleep 0.1; done
  port="$(cat "$work/hook.port" 2>/dev/null)"
  send() { NOTIFY="${2:-down}" ALERT_WEBHOOK_URL="${1}" HOME_TEXT="실패 (503)" API_TEXT="정상 (405)" FIRST_FAIL=100 END_EPOCH=1000 NOW_EPOCH=1000 FAILS=2 BASE_URL=https://example.invalid RUN_URL=run "$script" send 2>/dev/null; }
  hook="http://127.0.0.1:$port"
  expect "웹훅 204 → sent" "$(send "$hook/204")" "sent"
  expect "웹훅 200 → sent" "$(send "$hook/200")" "sent"
  expect "웹훅 302 → failed(리다이렉트를 따라가지 않음)" "$(send "$hook/302")" "failed"
  expect "웹훅 429 → failed" "$(send "$hook/429")" "failed"
  expect "웹훅 500 → failed" "$(send "$hook/500")" "failed"
  expect "웹훅 503 → failed" "$(send "$hook/503")" "failed"
  expect "웹훅 연결 실패 → failed" "$(send "http://127.0.0.1:9/x")" "failed"
  expect "비밀값 없음 → nosecret" "$(send "")" "nosecret"
  expect "알림 없음 → none" "$(send "$hook/204" none)" "none"
  # 윈도우 Git Bash의 curl은 한글 인자를 코드 페이지로 보내 글자가 깨지므로 ASCII 부분(JSON 틀, 값)만 확인한다.
  expect "본문은 JSON content에 확인 결과와 주소·실행 기록을 담아 6번 보냄" "$(grep -cE '^/[0-9]+ \{"content":".*\(503\)\\n.*\(405\)\\n.*https://example.invalid\\n.*run"\}$' "$work/hook.log")" "6"
  # 상태 판정 → 실제 전송 → finish를 이어서 돌린다. 인자: 상태 폴더, 웹훅 주소, 확인 결과
  real() {
    local out="$work/ro"; : >"$out"
    STATE_DIR="$work/$1" RESULT="$3" FORCE_NOTIFY=false NOW_EPOCH=1000 OUT_FILE="$out" "$script" decide
    NOTIFY="$(sed -n 's/^NOTIFY=//p' "$out")"; BEFORE="$(sed -n 's/^BEFORE=//p' "$out")"
    SENT="$(send "$2" "$NOTIFY")"
    : >"$out"; STATE_DIR="$work/$1" SEND_RESULT="$SENT" BEFORE="$BEFORE" OUT_FILE="$out" "$script" finish
  }
  # 302·429·500에서는 미전송이 남아 다음 실행이 다시 보내고, 성공하면 지워진다
  for code in 302 429 500; do
    d="w$code"; real $d "$hook/204" fail; real $d "$hook/$code" fail
    expect "웹훅 $code → 장애 알림 전송 결과" "$SENT" "failed"
    expect "웹훅 $code → 미전송 표시 유지" "$(cut -d' ' -f4 "$work/$d/state")" "down"
    real $d "$hook/204" fail
    expect "웹훅 $code 다음 실행 재시도 알림" "$NOTIFY:$SENT" "down:sent"
    expect "웹훅 $code 뒤 재시도 성공 → 미전송 해제" "$(cut -d' ' -f4 "$work/$d/state")" "none"
    real $d "$hook/204" fail; expect "웹훅 $code 뒤 중복 없음" "$NOTIFY" "none"
  done
  kill "$hook_pid" 2>/dev/null
else
  expect "node가 있어야 가짜 웹훅 검사를 할 수 있음" "없음" "있음"
fi

# 12. 응답이 끊기거나 늦으면 정상으로 보지 않는다(로컬 서버, 실제 디스코드 전송 없음)
#     /ok: 정상. /cut-home: 첫 화면 200+CSP+Content-Length 64 뒤 3바이트만 보내고 끊김. /cut-api: API 405 본문이 끊김.
#     /slow-home: 첫 화면 200+CSP 헤더 뒤 본문이 멈춤(시간 초과). 시간 제한은 CURL_MAX_TIME으로 줄여 돌린다.
if command -v node >/dev/null 2>&1; then
  node -e '
    const http = require("http"), fs = require("fs");
    const csp = { "content-security-policy": "default-src \u0027self\u0027" };
    const partial = (res, code, hang) => {
      res.writeHead(code, { ...csp, "content-length": 64 }); res.write("abc");
      if (!hang) setTimeout(() => res.socket.destroy(), 50);
    };
    http.createServer((req, res) => {
      const [, kind, ...rest] = req.url.split("/"); const api = rest[0] === "api";
      if (kind === "cut-home" && !api) return partial(res, 200, false);
      if (kind === "slow-home" && !api) return partial(res, 200, true);
      if (kind === "cut-api" && api) return partial(res, 405, false);
      res.writeHead(api ? 405 : 200, csp); res.end("ok");
    }).listen(0, "127.0.0.1", function () { fs.writeFileSync(process.argv[1], String(this.address().port)); });
  ' "$work/srv.port" &
  srv_pid=$!
  trap 'kill "$hook_pid" "$srv_pid" 2>/dev/null; rm -rf "$work"' EXIT
  for _ in $(seq 1 50); do [ -s "$work/srv.port" ] && break; sleep 0.1; done
  srv="http://127.0.0.1:$(cat "$work/srv.port" 2>/dev/null)"
  chk() { # <경로> → RESULT·HOME_TEXT·API_TEXT를 CK_*에 담고 stderr 로그를 CK_LOG에 담는다
    local o="$work/ck.env"; : >"$o"
    CK_LOG="$(BASE_URL="$srv/$1" OUT_FILE="$o" RETRY_WAIT=0 CURL_MAX_TIME=1 "$script" check 2>&1 >/dev/null)"
    CK_RESULT="$(sed -n 's/^RESULT=//p' "$o")"; CK_HOME="$(sed -n 's/^HOME_TEXT=//p' "$o")"; CK_API="$(sed -n 's/^API_TEXT=//p' "$o")"
  }
  chk ok; expect "대조: 정상 응답은 정상" "$CK_RESULT $CK_HOME $CK_API" "ok 정상 (200) 정상 (405)"
  # 정상 → 장애(down 상태)에서 시작해 끊긴 응답이 복구 알림을 만들지 않는지 본다
  for c in cut-home cut-api slow-home; do
    d="cut-$c"; run $d fail; run $d fail
    chk $c
    expect "$c: 점검 결과는 실패(재시도 포함)" "$CK_RESULT" "fail"
    run $d "$CK_RESULT"
    expect "$c: 끊긴 응답은 복구 알림 없음" "$NOTIFY" "none"
    expect "$c: 장애 상태 유지" "${STATE%% *}" "down"
  done
  chk cut-home; expect "첫 화면 본문이 끊기면 연결 실패, 로그에 종료값 18" "$CK_HOME|$(echo "$CK_LOG" | grep -c '첫 화면: curl 종료값 18')" "연결 실패|2"
  chk cut-api; expect "API 405 본문이 끊기면 연결 실패(첫 화면은 정상)" "$CK_API|$CK_HOME" "연결 실패|정상 (200)"
  chk slow-home; expect "첫 화면 시간 초과는 연결 시간 초과, 로그에 종료값 28" "$CK_HOME|$(echo "$CK_LOG" | grep -c '첫 화면: curl 종료값 28')" "연결 시간 초과|2"
  kill "$srv_pid" 2>/dev/null
else
  expect "node가 있어야 끊긴 응답 검사를 할 수 있음" "없음" "있음"
fi

# 13. 점검이 끝나지 않으면(check.env 없음 또는 RESULT 없음) 판정하지 않고 상태·미전송 기록을 보존한다
run k fail
before_state="$(cat "$work/k/state")"
: >"$work/judge.out"
CHECK_ENV="$work/없는파일.env" STATE_DIR="$work/k" OUT_FILE="$work/judge.out" NOW_EPOCH=2000 "$script" judge 2>/dev/null
expect "check.env 없음 → 출력 없음(NOTIFY 비어 있음)" "$(wc -c <"$work/judge.out" | tr -d ' ')" "0"
expect "check.env 없음 → 직전 실패 1회 상태 보존" "$(cat "$work/k/state")" "$before_state"
printf 'HOME_TEXT=정상 (200)\\n' >"$work/partial.env"
CHECK_ENV="$work/partial.env" STATE_DIR="$work/k" OUT_FILE="$work/judge.out" NOW_EPOCH=2000 "$script" judge 2>/dev/null
expect "RESULT 없음 → 판정하지 않고 상태 보존" "$(wc -c <"$work/judge.out" | tr -d ' '):$(cat "$work/k/state")" "0:$before_state"
printf 'RESULT=fail\nHOME_TEXT=연결 실패\nAPI_TEXT=정상 (405)\n' >"$work/done.env"
CHECK_ENV="$work/done.env" STATE_DIR="$work/k" OUT_FILE="$work/judge.out" NOW_EPOCH=2000 "$script" judge 2>/dev/null
expect "실제로 끊겨 RESULT=fail이면 지금처럼 집계(두 번째 실패 → 장애 알림)" "$(sed -n 's/^NOTIFY=//p' "$work/judge.out")" "down"
expect "워크플로 알림 단계는 NOTIFY가 비면 건너뜀" "$(grep -c "if: always() && steps.decide.outputs.NOTIFY != ''" "$workflow")" "1"
expect "워크플로 판정 단계는 judge를 씀" "$(grep -c 'uptime.sh judge' "$workflow")" "1"

printf '| 사례 | 기대 | 실제 | 결과 |\n|---|---|---|---|\n%s\n통과 %s, 실패 %s\n' "$log" "$pass" "$fail"
[ "$fail" -eq 0 ]
