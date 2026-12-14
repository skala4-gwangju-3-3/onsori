# 온소리 온디바이스

사진이 휴대폰 밖으로 나가지 않는 개인용 판. 설계와 근거는 `track-v2/ondevice/REPORT.md`.

## 폴더

| 경로 | 역할 |
|---|---|
| `pipeline.js` | 두뇌(순수 JS, 웹뷰·Node 양쪽). 줄 → 행 → 후보 → 모델 질문 → `x` |
| `scam_rules.json` | 사기 낱말(`cue`, `theme`, `messageCue`). `version`·`date`를 올리며 다듬는다 |
| `fixtures/hard_out.json` | 어려운 고지서 6종에 대한 기기 안 모델의 기록된 답(검사 12의 고정 자료) |
| `../test/ondevice.mjs` | 두뇌의 안전 규칙 검사. `npm test`가 돌린다 |
| `bridge.js` | 껍데기가 페이지보다 먼저 넣는 다리. 페이지의 `POST /api/analyze`를 가로채 네이티브 `read`·`llm` → 두뇌 → `assemble`. 플랫폼 차이는 `native(name, payload)` 한 함수에만 있다 |
| `fixtures/electric_lines.json` | 전기요금 견본을 Vision이 읽은 줄(네 귀퉁이 포함). `../test/bridge.mjs`의 고정 자료 |
| `apple/` | 맥·아이폰 껍데기(`apple/README.md`) |
| `android/` | 갤럭시 껍데기(`android/README.md`). ML Kit 한국어 글자 인식 + Gemini Nano, 인터넷 권한 없음 |

## 네이티브 부르기 (`bridge.js`의 `native`)

- 아이폰·맥: `webkit.messageHandlers[name].postMessage(payload)`가 답을 약속(promise)으로 돌려준다.
- 갤럭시: `OnsoriNative.postMessage(JSON.stringify({ id, name, payload }))`. 네이티브는 같은 `id`로 `{ id, result }` 또는 `{ id, error }`를 JSON 글자로 답한다(`OnsoriNative.onmessage`). `id`가 맞지 않는 답은 버린다(`test/bridge.mjs`).

`api/`와 `public/`은 건드리지 않는다. `pipeline.js`가 만든 `x`는 서버 모델 답과 같은 모양이라 `api/analyze.js`의 `assemble(x, null, 오늘)`이 그대로 받는다.
`scam_rules.json`은 `import … with { type: 'json' }`로 읽는다. 껍데기의 주소 핸들러는 이 파일을 `application/json`으로 내려줘야 한다.

## 입력과 출력

네이티브가 두뇌에 주는 것(아이폰·갤럭시 같은 모양):

- `read(image)` → `{ lines: [{ text, conf, c: [[x,y]×4] }], tableRows: ["이름 | 값"], ms }`
- `llm({ instructions, prompt, props })` → `{ answer }` 또는 `{ error }`

두뇌가 하는 일: `prepare(lines, today, tableRows)` → `{ rows, prompt, props, amounts, dates, phones, cues, … }` →
(모델 호출) → `toX(p, answer | null, { twoKey: true })` → `x`. 모델이 없거나 거절하면 `answer`에 `null`을 넣는다.
`reread(candidate, again)`은 금액·기한 줄을 다시 읽은 글자와 비교하는 자리다. 아직 `toX`가 부르지 않는다(네이티브 연결은 묶음 2).

## 두 열쇠 원칙

모델은 후보 번호만 고르고 숫자를 직접 쓰지 못한다. 모델이 고른 값은 규칙의 열쇠(그 줄에 '청구 금액·납부 기한' 같은 이름표가 있다)도 맞을 때만 확정한다.
이름표가 없으면 값은 두되 근거를 비워 `assemble`이 '확실하지 않음 → 기관에 확인'으로 돌린다. 모델의 문자 화면 판단과 사기 판단은 쓰지 않고, 사기 신호는 원문에 낱말이 있을 때만 인정한다.
