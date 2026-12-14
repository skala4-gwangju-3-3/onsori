"""온소리 구성도 spec 3개를 만든다. 상자·화살표·라벨의 코드 근거는 ../근거표.md 에 있다.

    python3 -I make_specs.py <출력 폴더>

system.architecture.json  시스템 구성도 (강조: fn)
request.sequence.json     요청 한 번의 흐름 (강조: api)
judge.architecture.json   판독 결과를 믿을 수 있게 하는 확인 (강조: quote)
"""
import json
import pathlib
import sys

OUT = pathlib.Path(sys.argv[1])


def save(name, spec):
    (OUT / name).write_text(json.dumps(spec, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def comp(id_, type_, label, sub, x, y, w=190, h=72):
    # h 를 키우면 y 를 (h-72)/2 만큼 올려 같은 줄 상자와 가운데를 맞춘다
    return {"id": id_, "type": type_, "label": label, "sublabel": sub, "pos": [x, y - (h - 72) // 2], "size": [w, h]}


def conn(id_, a, b, label, variant=None, **kw):
    c = {"id": id_, "from": a, "to": b, "label": label}
    if variant:
        c["variant"] = variant
    c.update(kw)
    return c


# ---------------------------------------------------------------- system (architecture)
# 격자 칸: 열 x, 행 y. 간격을 바꾸려면 이 두 표만 고친다.
X = {"a": 40, "b": 420, "c": 870, "d": 1150, "e": 1550}
Y = {0: 110, 1: 280, 2: 450}

system = {
    "schema_version": 1,
    "diagram_type": "architecture",
    "meta": {
        "title": "온소리 시스템 구성도",
        "locale": "ko",
        "quality_profile": "showcase",
        "viewBox": [1800, 680],
        "legend": {"mode": "auto", "entries": {
            "frontend": {"label": "휴대폰 브라우저 안"},
            "backend": {"label": "서버 코드"},
            "security": {"label": "요청 제한"},
            "cloud": {"label": "Vercel 플랫폼"},
            "external": {"label": "외부 AI API"},
        }},
    },
    "components": [
        comp("frame", "frontend", "촬영 판정", "frame.js · 기기 안에서만", X["a"], Y[0] + 30),
        comp("core", "frontend", "화면 규칙", "core.js · 주의·위험이면 고정 문구", X["a"], Y[1], w=250),
        comp("speech", "frontend", "음성·신호음·진동", "브라우저 API · 기기 음성 먼저", X["a"], Y[2], w=230),
        comp("app", "frontend", "화면·사진 준비", "app.js · 동의 · 짧은 변 1200px 이하 JPEG", X["b"], Y[1], w=230, h=100),
        comp("static", "cloud", "정적 파일 public/", "보안 헤더(CSP 등)", X["c"], Y[0] - 20, w=240),
        comp("fn", "backend", "서버 함수 /api/analyze", "요청 검사 · 원문 대조 · 가림", X["c"], Y[1], w=240, h=100),
        comp("mem", "security", "요청 제한", "IP별 요청 시각 · 서버 메모리", X["c"], Y[2], w=240),
        comp("log", "cloud", "서버 로그", "응답 코드·시간·오류 종류", X["d"], Y[2], w=220),
        comp("claude", "external", "Anthropic API", "Claude Sonnet 5.5", X["e"], Y[1], w=200, h=100),
    ],
    "boundaries": [
        {"kind": "region", "label": "휴대폰 브라우저", "wraps": ["frame", "core", "speech", "app"], "pad": 40},
        {"kind": "region", "label": "Vercel", "wraps": ["static", "fn", "mem", "log"], "pad": 40},
    ],
    "connections": [
        conn("app-frame", "app", "frame", "0.25초마다 화면", fromSide="top", toSide="right"),
        conn("app-core", "app", "core", "보일 것·읽을 말", fromSide="left", toSide="right"),
        conn("app-speech", "app", "speech", "낭독·신호음", fromSide="bottom", toSide="right"),
        conn("static-app", "static", "app", "HTML·JS·CSS", fromSide="left", toSide="top", labelSegment=0, labelDx=60),
        conn("app-fn", "app", "fn", "POST 사진(JPEG)", "emphasis", fromSide="right", toSide="left"),
        conn("fn-app", "fn", "app", "검증하고 가린 JSON", "emphasis", fromSide="left", toSide="right", labelDy=26),
        conn("fn-claude", "fn", "claude", "사진 + 지시", "emphasis", fromSide="right", toSide="left", labelDy=26),
        conn("claude-fn", "claude", "fn", "JSON 스키마 출력", fromSide="left", toSide="right"),
        conn("fn-mem", "fn", "mem", "IP당 10분 10건", "dashed", fromSide="bottom", toSide="top"),
        conn("fn-log", "fn", "log", "사진·글은 안 남김", "dashed", fromSide="bottom", toSide="top"),
    ],
}

# ---------------------------------------------------------------- request (sequence)
# 메시지 y 는 차례대로 STEP 간격, 구간이 바뀌면 GAP 을 더한다. 구간(segments)은 메시지에서 계산한다.
STEP, GAP, Y0 = 34, 34, 196
msgs = [
    # (id, from, to, label, variant, 구간)
    ("tap", "user", "app", "사진 찍기 · 앨범에서 고르기 · 가상 샘플", "default", "prep"),
    ("consent", "app", "user", "동의 전이면 보내기 전에 묻기(가상 샘플은 안 물음)", "dashed", "prep"),
    ("nocam", "app", "user", "카메라를 못 열면 기본 카메라로 찍기", "dashed", "prep"),
    ("frame", "app", "frame", "앱 카메라: 0.25초마다 160px 화면", "default", "prep"),
    ("state", "frame", "app", "판정: 잘림·흔들림·좋음 등", "default", "prep"),
    ("guide", "app", "user", "안내 말 · 판정이 바뀌면 신호음·진동", "default", "prep"),
    ("ready", "frame", "app", "좋음 약 1초 → 자동 촬영", "default", "prep"),
    ("shot", "app", "user", "자동 촬영이면 '찍었어요' → 1초 뒤 보냄(그사이 취소 가능)", "dashed", "prep"),
    ("post", "app", "api", "POST /api/analyze · 짧은 변 1200·긴 변 4000px 이하 JPEG(EXIF 없음)", "emphasis", "server"),
    ("deny", "api", "app", "요청 검사에서 거절: 405·415·429·400·413", "dashed", "server"),
    ("read1", "api", "claude", "1차 판독(JSON 스키마)", "emphasis", "server"),
    ("ans1", "claude", "api", "값·구절·확신도, 위험 등급·신호", "default", "server"),
    ("read2", "api", "claude", "확신도 high가 아닌 값이 있으면 2차 판독", "dashed", "server"),
    ("ans2", "claude", "api", "금액·기한 두 번째 값", "dashed", "server"),
    ("fail", "api", "app", "모델 실패·시간 초과: 502", "dashed", "server"),
    ("json", "api", "app", "위험 등급·원문 대조·글 거르기·가림을 거친 JSON", "emphasis", "server"),
    ("view", "app", "core", "보일 것·읽을 말 만들기", "default", "result"),
    ("words", "core", "app", "고정 문구 또는 확인된 값", "default", "result"),
    ("show", "app", "user", "결과 화면 · 신호음·진동 · 낭독", "emphasis", "result"),
    ("retake", "app", "user", "다시 찍어 주세요 · 새로 찍기", "dashed", "result"),
    ("error", "app", "user", "실패하면 오류 안내 · 다시 해 보기", "dashed", "result"),
    ("next", "user", "app", "일정 등록 · 전화하기 · 문의 문자 복사 · 숫자 천천히 듣기", "default", "next"),
]
SEG_LABEL = {"prep": "촬영(휴대폰 안)", "server": "판독(서버)", "result": "결과(휴대폰 안)", "next": "이어서 할 일"}
messages, ys = [], {}
y, prev = Y0, None
for id_, a, b, label, variant, seg in msgs:
    if prev is not None and seg != prev:
        y += GAP
    messages.append({"id": id_, "from": a, "to": b, "y": y, "label": label, "variant": variant})
    ys[id_] = (y, seg)
    prev = seg
    y += STEP
segments = []
for seg, label in SEG_LABEL.items():
    yy = [v[0] for v in ys.values() if v[1] == seg]
    segments.append({"from": min(yy) - 32, "to": max(yy) + 11, "label": label})  # 첫 라벨이 띠 테두리에 걸리지 않게

request = {
    "schema_version": 1,
    "diagram_type": "sequence",
    "meta": {
        "title": "요청 한 번의 흐름",
        "locale": "ko",
        "quality_profile": "showcase",
        "column_fit": "spread",
        "viewBox": [1700, y + 120],
        "legend": {"mode": "auto", "entries": {
            "default": {"label": "요청·안내·돌려주는 값"},
            "emphasis": {"label": "판독 요청과 결과"},
            "dashed": {"label": "그럴 때만 일어나는 갈래"},
        }},
    },
    "participants": [
        {"id": "user", "type": "external", "label": "사용자"},
        {"id": "frame", "type": "frontend", "label": "촬영 판정 frame.js"},
        {"id": "app", "type": "frontend", "label": "화면·사진 준비 app.js"},
        {"id": "core", "type": "frontend", "label": "화면 규칙 core.js"},
        {"id": "api", "type": "backend", "label": "서버 함수 api/analyze.js"},
        {"id": "claude", "type": "external", "label": "Anthropic API"},
    ],
    "segments": segments,
    "messages": messages,
    "activations": [
        {"participant": "api", "from": ys["post"][0] - 6, "to": ys["json"][0] + 6, "type": "backend"},
        {"participant": "claude", "from": ys["read1"][0] - 6, "to": ys["ans2"][0] + 6, "type": "external"},
        {"participant": "core", "from": ys["view"][0] - 6, "to": ys["words"][0] + 6, "type": "frontend"},
    ],
}

# ---------------------------------------------------------------- judge (architecture 배치, 위→아래)
# dataflow 는 칸 간격 215px·칸 폭 168px 고정이라 한글 상자·라벨이 들어가지 않아 좌표를 직접 주는 배치를 쓴다.
JX = {0: 100, 1: 460, 2: 820}
JY = {0: 80, 1: 330, 2: 500, 3: 750, 4: 920}
W = 240

judge = {
    "schema_version": 1,
    "diagram_type": "architecture",
    "meta": {
        "title": "판독 결과를 믿을 수 있게 하는 확인",
        "locale": "ko",
        "quality_profile": "showcase",
        "viewBox": [1120, 1120],
        "legend": {"mode": "auto", "entries": {
            "external": {"label": "AI가 낸 답"},
            "security": {"label": "코드가 하는 확인"},
            "backend": {"label": "서버 코드"},
            "frontend": {"label": "브라우저 화면·음성"},
        }},
    },
    "components": [
        comp("cand", "external", "금액·기한 후보", "값 + 인쇄된 구절 + 확신도", JX[0], JY[0], W),
        comp("recheck", "external", "두 번째 판독", "확신도 high가 아닌 값이 있을 때만", JX[1], JY[0], W),
        comp("risk", "external", "위험 등급·본 사실", "낮음·주의·위험 + 신호 8가지", JX[2], JY[0], W),
        comp("quote", "security", "원문 대조", "구절에 같은 숫자가 통째로 있나", JX[0], JY[1], W),
        comp("agree", "security", "두 값 비교", "두 번 읽은 값이 같은가", JX[1], JY[1], W),
        comp("floor", "security", "신호별 하한", "모델 등급과 하한 중 높은 쪽", JX[2], JY[1], W),
        comp("build", "backend", "응답 조립", "확인하지 못한 값 지움 · 주의·위험이면 비움 · 가림", JX[1] - 60, JY[2], W + 120),
        comp("view", "frontend", "보일 것·읽을 말", "core.js · 주의·위험이면 고정 문구만", JX[1] - 10, JY[3], W + 20),
        comp("ok", "frontend", "기한·금액·할 일", "'원문과 일치' 표시", JX[0], JY[4], W),
        comp("unsure", "frontend", "확실하지 않음", "다시 찍기 또는 기관 확인 안내", JX[1], JY[4], W),
        comp("warn", "frontend", "사기 경고", "고정 문구 · 신고 112·1394·118", JX[2], JY[4], W),
    ],
    "boundaries": [
        {"kind": "region", "label": "AI가 낸 답(Anthropic API)", "wraps": ["cand", "recheck", "risk"], "pad": 40},
        {"kind": "security-group", "label": "서버 함수", "wraps": ["quote", "agree", "floor", "build"], "pad": 40},
        {"kind": "region", "label": "브라우저", "wraps": ["view", "ok", "unsure", "warn"], "pad": 40},
    ],
    "connections": [
        conn("cand-quote", "cand", "quote", "값 + 구절", None, fromSide="bottom", toSide="top"),
        conn("cand-agree", "cand", "agree", "첫 번째 값", "dashed", fromSide="right", toSide="left"),
        conn("recheck-agree", "recheck", "agree", "두 번째 값", "dashed", fromSide="bottom", toSide="top"),
        conn("risk-floor", "risk", "floor", "등급 + 신호", None, fromSide="bottom", toSide="top"),
        conn("quote-build", "quote", "build", "맞음 / 틀림", fromSide="bottom", toSide="left"),
        conn("agree-build", "agree", "build", "같음 / 다름", fromSide="bottom", toSide="top"),
        conn("floor-build", "floor", "build", "낮음·주의·위험", fromSide="bottom", toSide="right"),
        conn("build-view", "build", "view", "검증하고 가린 JSON", "emphasis", fromSide="bottom", toSide="top"),
        conn("view-ok", "view", "ok", "모두 확정", fromSide="left", toSide="top"),
        conn("view-unsure", "view", "unsure", "확정 못 함", fromSide="bottom", toSide="top"),
        conn("view-warn", "view", "warn", "주의·위험", fromSide="right", toSide="top"),
    ],
}

OUT.mkdir(parents=True, exist_ok=True)
save("system.architecture.json", system)
save("request.sequence.json", request)
save("judge.architecture.json", judge)
print("spec 3개:", OUT)

# 그림의 상자·부제·선 라벨이 근거표(../근거표.md)에 글자 그대로 있는지 본다. 하나라도 없으면 멈춘다.
table = (pathlib.Path(__file__).resolve().parent.parent / "근거표.md").read_text(encoding="utf-8")
texts = [c[k] for c in system["components"] + judge["components"] + request["participants"] for k in ("label", "sublabel") if c.get(k)]
texts += [e["label"] for e in system["connections"] + judge["connections"] + request["messages"]]
missing = sorted({t for t in texts if t not in table})
if missing:
    sys.exit("근거표에 없는 그림 글자: " + " | ".join(missing))
print(f"근거표 대조: 그림 글자 {len(set(texts))}개 모두 근거표에 있음")
