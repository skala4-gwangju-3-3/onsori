# 온디바이스 측정 (`ondevice/eval/`)

맥에서 실제로 잰다: Apple Vision 글자 인식 + 이 맥의 기기 안 모델(Foundation Models). 실제 AI 호출·네트워크 없음.

```sh
EVAL_OUT=/path/to/results ONSORI_52_SRC=/path/to/sources sh ondevice/eval/run_eval.sh   # 처음부터(글자 인식 + 모델 약 3분). --reuse: 채점만 다시
EVAL_OUT=/path/to/results python3 ondevice/eval/selftest_score.py   # 채점 문턱이 실제로 무는지(합격 자료 통과, 한 군데 망가뜨리면 실패)
```

| 파일 | 역할 |
|---|---|
| `make_sets.py` → `sets/`, `answers.json` | 어려운 고지서 24장 + 스미싱 32장 + 정상 문자 10장을 그리고 **그릴 때 정답을 함께 적는다.** 측정 뒤 정답을 바꾸지 않는다 |
| `ocr_corners.swift`, `doc_ocr.swift` | 글자 인식(줄 + 네 귀퉁이)과 표의 행. 안드로이드 흉내는 표의 행을 빼고 귀퉁이만 쓴다 |
| `fm/main.swift` | 앱이 쓰는 `Shared/Model.swift`의 `Model.ask`를 그대로 불러 모델에 묻는다(WebView 없이) |
| `eval_choice.mjs <52\|hard\|smish> [--android]` | 한 세트를 `prepare → 모델 → toX → assemble`로 돌려 `preds_*.json`을 만든다 |
| `score_choice.py [--android]` | `ondevice/README.md` 측정 표의 '기준'으로 채점. 출하 조건('규칙만', '모델 있음') 중 하나라도 기준 미달이면 종료 코드 1 |
| `hard_cases.mjs` | 손으로 쓴 고지서 6종(증명 때부터 있던 것) |
| `results/score.txt`, `results/score_android.txt` | `ondevice/README.md` 측정 표의 숫자를 옮겨 온 채점 결과(애플, 안드로이드 흉내). 다시 재면 `EVAL_OUT` 폴더에 같은 이름으로 생긴다 |

**평가 자료는 모두 가상 자료다.** 스미싱 세트의 회사 이름·주소·전화번호는 사기 예시로 지어낸 것이니 그 주소에 접속하거나 번호로 연락하지 말 것.

52장의 원본 사진·정답은 저장소 밖에 있다. 그 폴더를 `ONSORI_52_SRC`로 알려 주고, 없으면 "52장 건너뜀"을 찍고 새 두 세트만 잰다.
`run_eval.sh`는 출하 조건 중 하나라도 기준에 못 미치면 종료 코드 1로 끝난다.
모델이 다른 해·다른 OS에서는 같은 숫자가 안 나올 수 있다(모델이 바뀐다). 비교할 때는 같은 맥에서 다시 돌린다.
