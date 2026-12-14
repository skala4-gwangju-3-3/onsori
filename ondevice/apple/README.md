# 애플 껍데기 (맥 · 아이폰)

웹 화면(`public/`)을 한 글자도 고치지 않고 `WKWebView` 안에서 돌린다. 사진 읽기(Vision)와 기기 안 모델(Foundation Models)만 네이티브가 한다.

| 경로 | 역할 |
|---|---|
| `Shared/Shell.swift` | `onsori://app/` 주소로 앱 안 파일을 내줌(폴더 밖 경로는 404, `vercel.json`과 같은 CSP), http·https·ws 차단 규칙, 웹뷰 설정, `onsori:` 밖 주소 거절(`tel:`만 시스템으로), 카메라는 우리 주소에만, 일정 파일 받기 |
| `Shared/Reader.swift` | `read`: 사진 → 줄(글자, 신뢰도, 네 귀퉁이 픽셀) + 표의 행. `region`을 주면 그 부분만 다시 읽는다 |
| `Shared/Model.swift` | `llm`: 후보 번호 고르기. 모델이 없거나 거절하면 `{ error }`를 돌려주고, 페이지가 규칙만으로 이어서 읽는다 |
| `macOS/` | 맥 앱. `build_mac.sh`는 Command Line Tools의 `swiftc`만으로 `build/온소리.app`을 만든다. 사진 파일을 창에 끌어다 놓거나 '앨범에서 고르기'로 연다 |
| `iOS/` | 아이폰 앱 소스. `App.swift`(SwiftUI), `Info.plist`, `project.yml`(XcodeGen) |
| `stage_web.sh` | 앱에 넣을 웹 파일을 한 폴더(`web/`)로 모은다: `public/` 전부, 그리고 `_od/` 아래에 `pipeline.js`·`scam_rules.json`·`bridge.js`·`api/analyze.js` |
| `check.sh`, `check/main.swift` | 맥에서 도는 자가 점검(아래) |

## 맥

```sh
sh ondevice/apple/macOS/build_mac.sh      # → ondevice/apple/build/온소리.app
open ondevice/apple/build/온소리.app
sh ondevice/apple/check.sh                # 자가 점검. 창이 잠깐 뜨고 소리는 나지 않는다. 30초쯤
```

`check.sh`가 보는 것: ① 견본 5장이 결과 화면까지 간다(창에 끌어다 놓은 것과 같은 길) ② 밖으로 나간 요청 0건(127.0.0.1에 띄운 시험 수신기에 닿은 요청 수) ③ 밖으로 가는 `fetch`·`<img>`가 막힌다: 실제 화면에서, CSP가 직접 막았는지, CSP 없는 빈 화면에서 차단 규칙만으로도 막히는지 ④ 전기요금 견본의 금액·기한·문의 전화 ⑤ 폴더 밖 경로(`..%2f`) 404 ⑥ `onsori://app` 밖 주소로 가지 않는다 ⑦ 웹 속성 보기가 꺼져 있다, 그리고 영역 다시 읽기. 창 캡처 두 장을 `build/check-out/`에 남긴다. 실패가 하나라도 있으면 0이 아닌 코드로 끝난다.

## 아이폰 (Xcode를 설치한 뒤)

```sh
brew install xcodegen
cd ondevice/apple/iOS && xcodegen generate && open Onsori.xcodeproj
```

Signing & Capabilities에서 팀(Apple ID)을 고르고 아이폰에 실행한다. 빌드할 때 `stage_web.sh`가 웹 파일을 앱 안 `web/`으로 넣는다. iOS 26 이상(Foundation Models). 모델이 없는 기종은 규칙만으로 읽는다.

## 지키는 것

- 앱에 네트워크 코드가 없다. 웹뷰는 `onsori://app/`만 연다. 차단 규칙을 못 만들면 화면을 아예 열지 않는다.
- 서류 글자를 `print`·`NSLog`·파일에 남기지 않는다. 모델 오류도 종류(`refused`, `unavailable` 등)만 돌려준다.
- 웹뷰는 Safari 웹 속성 보기를 막는다(`isInspectable = false`). Xcode에서 그냥 실행한 Debug 빌드도 같다. 개발할 때만 Swift 플래그 `-D ONSORI_INSPECT`로 켠다.
- Xcode를 깔았는데 약관 동의(`sudo xcodebuild -license accept`) 전이면 `swiftc`가 멈춘다. 그때는 `DEVELOPER_DIR=/Library/Developer/CommandLineTools sh …`로 돌린다.
- 아이폰은 앱이 뒤로 갈 때 화면을 가린다(앱 전환 화면에 결과가 남지 않게). 일정 파일은 공유 시트로 넘기고, 시트가 닫히면 지운다.
