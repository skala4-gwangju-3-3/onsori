# 애플 껍데기 (맥 · 아이폰)

웹 화면(`public/`)을 그대로 복사해 `WKWebView` 안에서 돌린다(웹판 코드는 `window.onsoriOnDevice`를 보고 문구만 바꾼다). 사진 읽기(Vision)와 기기 안 모델(Foundation Models)만 네이티브가 한다.

| 경로 | 역할 |
|---|---|
| `Shared/Shell.swift` | `onsori://app/` 주소로 앱 안 파일을 내줌(폴더 밖 경로는 404, `vercel.json`과 같은 CSP), http·https·ws 차단 규칙, 웹뷰 설정, `onsori:` 밖 주소 거절(`tel:`만 시스템으로), 카메라는 우리 주소에만, 일정 파일 받기 |
| `Shared/Reader.swift` | `read`: 사진 → 줄(글자, 신뢰도, 네 귀퉁이 픽셀) + 표의 행. `region`을 주면 그 부분만 다시 읽는다 |
| `Shared/Model.swift` | `llm`: 후보 번호 고르기. 모델이 없거나 거절하면 `{ error }`를 돌려주고, 페이지가 규칙만으로 이어서 읽는다 |
| `macOS/` | 맥 앱. `build_mac.sh`는 Command Line Tools의 `swiftc`만으로 `build/온소리.app`을 만든다. 사진 파일을 창에 끌어다 놓거나 '앨범에서 고르기'로 연다 |
| `iOS/` | 아이폰 앱 소스. `App.swift`(SwiftUI), `Info.plist`, `project.yml`(XcodeGen), `UITests/`(시뮬레이터 시험) |
| `stage_web.sh` | 앱에 넣을 웹 파일을 한 폴더(`web/`)로 모은다: `public/` 전부, 그리고 `_od/` 아래에 `pipeline.js`·`scam_rules.json`·`bridge.js`·`api/analyze.js` |
| `check.sh`, `check/main.swift` | 맥에서 도는 자가 점검(아래) |

## 맥

```sh
sh ondevice/apple/macOS/build_mac.sh      # → ondevice/apple/build/온소리.app
open ondevice/apple/build/온소리.app
sh ondevice/apple/check.sh                # 자가 점검. 창이 잠깐 뜨고 소리는 나지 않는다. 30초쯤
```

`check.sh`가 보는 것: ① 견본 5장이 결과 화면까지 간다(창에 끌어다 놓은 것과 같은 길) ② 밖으로 나간 요청 0건(127.0.0.1에 띄운 시험 수신기에 닿은 요청 수) ③ 밖으로 가는 `fetch`·`<img>`가 막힌다: 실제 화면에서, CSP가 직접 막았는지, CSP 없는 빈 화면에서 차단 규칙만으로도 막히는지 ④ 전기요금 견본의 금액·기한·문의 전화 ⑤ 폴더 밖 경로(`..%2f`) 404 ⑥ `onsori://app` 밖 주소로 가지 않는다 ⑦ 웹 속성 보기가 꺼져 있다, 그리고 영역 다시 읽기와 앱 아이콘. 창 캡처 두 장을 `build/check-out/`에 남긴다. 실패가 하나라도 있으면 0이 아닌 코드로 끝난다.

## 아이폰 (Xcode를 설치한 뒤)

`Onsori.xcodeproj`는 `project.yml`에서 만든다(git에 넣지 않는다). 빌드할 때 `stage_web.sh`가 웹 파일을 앱 안 `web/`으로 넣는다. iOS 26 이상(Foundation Models). 모델이 없거나 답하지 못하면 규칙만으로 읽는다.

```sh
brew install xcodegen
cd ondevice/apple/iOS && xcodegen generate
# 시뮬레이터 시험: 버튼을 접근성 이름으로 눌러 견본 읽기(첫 화면, 전기요금, 사기 문자, 다시 찍기, 일정 등록, 밝게·어둡게 가장자리)
xcodebuild test -project Onsori.xcodeproj -scheme Onsori -destination 'platform=iOS Simulator,name=iPhone 18 Pro'
```

- 시뮬레이터의 기기 안 모델은 '쓸 수 있음'이라고 답하지만 실제 질문은 바로 실패한다(iOS 27.2 시뮬레이터). 그래서 시뮬레이터 시험은 규칙만으로 읽는 길을 지난다.
- 시뮬레이터 화면의 접근성 트리를 읽는 도구 중 [AXe](https://github.com/cameroncooke/AXe) 기반 도구(예: AI 코딩 도우미가 쓰는 시뮬레이터 도구의 `snapshot_ui`)는 웹뷰 속 버튼을 못 본다(Safari도 같다). 그래서 화면 시험은 XCUITest로 쓴다. XCUITest는 본다.

### 내 아이폰에 설치 (무료 Apple 계정)

아직 실제 아이폰에 설치해 본 적은 없습니다. 아래는 Xcode의 일반 절차를 정리한 것입니다.

1. Xcode → Settings → Accounts → `+` → Apple ID로 로그인. 무료 계정은 '(이름) (Personal Team)'으로 보인다.
2. 아이폰을 USB로 잇고 '이 컴퓨터 신뢰'.
3. `open Onsori.xcodeproj` → 대상 Onsori → Signing & Capabilities → Team에서 Personal Team 고르기. 번들 ID가 이미 쓰였다고 나오면 `local.onsori.app` 뒤에 아무 글자나 붙인다.
4. 위쪽 기기 목록에서 내 아이폰을 고르고 실행(⌘R). 아이폰이 개발자 모드를 켜라고 하면 설정 → 개인정보 보호 및 보안 → 개발자 모드를 켜고 다시 시작한 뒤 다시 실행한다. 처음 한 번은 아이폰 설정 → 일반 → VPN 및 기기 관리 → 내 Apple ID → 신뢰.
5. 무료 계정 서명은 **7일** 뒤 끝난다. 앱이 안 열리면 3·4를 다시 하면 된다. `xcodegen generate`를 다시 하면 팀 선택이 지워진다.

명령 줄로 할 때(아이폰을 이은 채로. 팀 ID는 Signing 화면이나 Accounts의 팀 정보에 있다. 3에서 번들 ID를 바꿨으면 아래 두 곳도 같게):

```sh
xcrun devicectl list devices                                   # 기기 이름 확인
xcodebuild -project Onsori.xcodeproj -scheme Onsori -configuration Release -destination 'platform=iOS,name=<기기 이름>' \
  -derivedDataPath build/dd -allowProvisioningUpdates -allowProvisioningDeviceRegistration \
  DEVELOPMENT_TEAM=<팀ID> PRODUCT_BUNDLE_IDENTIFIER=local.onsori.app build
xcrun devicectl device install app --device '<기기 이름>' build/dd/Build/Products/Release-iphoneos/Onsori.app
xcrun devicectl device process launch --device '<기기 이름>' local.onsori.app
```

실기기에서 처음 볼 것: 카메라 권한 묻기와 찍기, 음성, '전화하기'가 전화 앱으로 넘어가는지, '일정 등록' → 빠른 보기의 '캘린더에 추가', 앱 전환 화면이 가려지는지, 기기 안 모델이 답하는지(Apple Intelligence 켜진 기종).

## 지키는 것

- 앱에 네트워크 코드가 없다. 웹뷰는 `onsori://app/`만 연다. 차단 규칙을 못 만들면 화면을 아예 열지 않는다.
- 서류 글자를 `print`·`NSLog`·파일에 남기지 않는다. 모델 오류도 종류(`refused`, `unavailable` 등)만 돌려준다.
- 웹뷰는 Safari 웹 속성 보기를 막는다(`isInspectable = false`). Xcode에서 그냥 실행한 Debug 빌드도 같다. 개발할 때만 Swift 플래그 `-D ONSORI_INSPECT`로 켠다.
- Xcode를 깔았는데 약관 동의(`sudo xcodebuild -license accept`) 전이면 `swiftc`가 멈춘다. 그때는 `DEVELOPER_DIR=/Library/Developer/CommandLineTools sh …`로 돌린다.
- 아이폰은 앱이 뒤로 갈 때 창 맨 위에 가림막을 얹는다. 결과 화면도, 그 위에 열린 일정 미리보기도 앱 전환 화면에 남지 않도록 만들었다. 자동 시험은 없고 시뮬레이터 스크린샷으로만 확인했다(실기기 확인 전).
- 일정 파일은 빠른 보기(Quick Look)로 열어 '캘린더에 추가'를 누를 수 있게 하고, 닫으면 지운다(공유 시트에는 캘린더가 없었다). 일정에는 요약과 할 일(금액 포함)이 들어간다. iCloud 캘린더에 넣으면 그 내용이 iCloud로 동기화된다. 사용자가 직접 누르는 일이지만 알고 쓰도록 적어 둔다.
- 웹뷰는 안전 영역 안에 두고, 시계 옆과 홈 막대 옆 띠만 페이지 바탕색으로 칠한다. 화면 끝까지 그리면 아래 '다시 듣기·멈추기'가 홈 막대 위로 내려간다(시험으로 확인).
