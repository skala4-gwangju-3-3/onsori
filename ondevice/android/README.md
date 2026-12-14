# 안드로이드 껍데기 (갤럭시)

웹 화면(`public/`)과 두뇌(`../pipeline.js`), 다리(`../bridge.js`), 서버의 조립 코드(`api/analyze.js`)를 그대로 복사해 웹뷰 안에서 돌린다(웹판 코드는 `window.onsoriOnDevice`를 보고 문구만 바꾼다). 사진 읽기(ML Kit 한국어 글자 인식, 앱에 묶음)와 기기 안 모델(Gemini Nano)만 네이티브가 한다.

| 경로 | 역할 |
|---|---|
| `src/main/kotlin/app/onsori/MainActivity.kt` | 웹뷰. 앱 안 파일을 `https://appassets.androidplatform.net/`으로 내줌(`vercel.json`과 같은 CSP, 다만 `connect-src`에 `blob:`), 우리 주소 밖 요청은 빈 403, `bridge.js`를 페이지보다 먼저 넣음, 다리(`OnsoriNative`) 응답, 앨범(사진 고르기), 카메라 권한, `tel:`만 전화 앱으로, 뒤로 가기, 일정 파일을 캘린더 앱으로, `FLAG_SECURE` |
| `src/main/kotlin/app/onsori/Reader.kt` | `read`: 사진 → 줄(글자, 신뢰도, 네 귀퉁이 픽셀). 표 인식은 없다. 두뇌가 귀퉁이로 기울기를 바로잡아 행을 묶는다 |
| `src/main/kotlin/app/onsori/Model.kt` | `llm`: 후보 번호 고르기. 모델이 없는 기기(에뮬레이터 포함)는 `{ error }` → 규칙만으로 읽는다. 모델을 내려받게 하지 않는다 |
| `src/main/assets/speech.js`, `src/main/kotlin/app/onsori/Speech.kt` | 앱 음성. 안드로이드 웹뷰에는 웹 음성(`speechSynthesis`)이 없어서, 페이지가 쓰는 부분만 채워 휴대폰의 TextToSpeech로 읽는다. **휴대폰에 깔린, 네트워크가 필요 없는 한국어 음성**이 있을 때만 켠다(읽는 글이 곧 서류 내용이라서). 없으면 페이지가 "이 기기에서는 소리로 읽어 드릴 수 없어요"를 띄우고 결과를 화면과 TalkBack으로 준다 |
| `src/androidTest/.../ShellTest.kt` | 기기 검사(아래) |
| `build.gradle.kts`의 `stageWeb` | 빌드할 때 웹 파일을 `build/generated/assets/stageWeb/web/`으로 모은다: `public/` 전부, `_od/` 아래에 `pipeline.js`·`scam_rules.json`·`bridge.js`·`api/analyze.js`. 복사본은 git에 들어가지 않는다 |

## 빌드

맥에 JDK 21과 Android SDK(플랫폼 36, 빌드 도구 36.0.0)가 있어야 한다. Android Studio로 이 폴더를 열어도 된다.

```sh
cd ondevice/android
export JAVA_HOME=$(/usr/libexec/java_home -v 21)
export ANDROID_HOME=/opt/homebrew/share/android-commandlinetools   # Homebrew로 설치했을 때. Android Studio면 ~/Library/Android/sdk
./gradlew assembleDebug        # → build/outputs/apk/debug/onsori-debug.apk
$ANDROID_HOME/build-tools/36.0.0/aapt dump permissions build/outputs/apk/debug/onsori-debug.apk   # INTERNET이 없어야 한다
```

## 기기 검사

에뮬레이터나 USB로 연결한 휴대폰 하나에서 돈다. 30초~1분 30초.

```sh
# 에뮬레이터가 없으면 한 번만 만든다(API 36, Google APIs, Pixel 7 모양. 인텔 맥은 arm64-v8a 대신 x86_64)
$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager "system-images;android-36;google_apis;arm64-v8a" && echo no | $ANDROID_HOME/cmdline-tools/latest/bin/avdmanager create avd -n onsori36 -k "system-images;android-36;google_apis;arm64-v8a" -d pixel_7
$ANDROID_HOME/emulator/emulator -avd onsori36 -no-window -no-audio -gpu swiftshader_indirect -camera-back emulated &
./gradlew connectedDebugAndroidTest
```

보는 것(15개): 견본 5장이 결과 화면까지 간다, `shouldInterceptRequest`가 본 주소가 전부 우리 주소, 전기요금의 금액·기한·문의 전화, 밖으로 가는 `fetch`·`<img>`를 CSP가 막음, 우리 주소 밖은 403, 앱이 소켓을 열지 못함(인터넷 권한 없음), `FLAG_SECURE`(캡처에 검게), 뒤로 가기가 페이지 안에서 움직임, 카메라 화면, 사진 고르기(취소 뒤 다시 열림), 전화 버튼 → 전화 앱, 일정 파일 → 캘린더 앱, 모델 답에서 보기 밖 번호를 버림, 음성(오프라인 한국어 음성만 고름, 문장이 휴대폰으로 가고 시작·끝 소식이 돌아옴, 음성이 있을 때만 페이지에 음성이 생김), 휴대폰의 어두운 화면을 페이지가 따름, 글자 크기를 바꿔도 결과 화면이 그대로, 페이지의 콘솔 출력이 시스템 로그에 안 남음, 웹뷰 원격 디버깅 소켓이 열리지 않음(`webViewDebuggingIsOffEvenInTheDebugBuild`). 이 마지막 시험은 `ro.debuggable=1`인 기기(에뮬레이터의 userdebug 이미지)에서는 건너뛴다. 그런 이미지는 앱이 꺼도 웹뷰 디버깅을 켜 두기 때문이다. 판매되는 갤럭시(user 빌드)에서 돌아야 의미가 있다.

## 실기기 설치 (갤럭시)

아직 실제 갤럭시에 설치해 본 적은 없습니다. 아래는 안드로이드의 일반 절차를 정리한 것입니다.

1. 휴대폰: 설정 > 휴대전화 정보 > 소프트웨어 정보 > **빌드번호**를 일곱 번 누른다 → 설정 > **개발자 옵션** > **USB 디버깅** 켜기.
2. USB-C 데이터 케이블로 맥에 연결하고, 휴대폰에 뜨는 "USB 디버깅을 허용할까요?"에서 허용.
3. 맥에서:

   ```sh
   $ANDROID_HOME/platform-tools/adb devices          # 휴대폰이 device로 보이면 된다
   $ANDROID_HOME/platform-tools/adb install -r build/outputs/apk/debug/onsori-debug.apk
   ```

4. 다시 빌드해 같은 명령으로 덮어 깔면 설정(글자 크기·화면 색)이 남는다. 같은 맥에서 빌드해야 한다(디버그 서명 키가 `~/.android/debug.keystore`에 있다).
5. 확인: 앱 정보 > 권한에 카메라만 있는지, 비행기 모드에서 '가상 샘플'과 사진 읽기가 되는지.
6. 앱이 소리를 내지 않으면: 설정 > 일반 > 글자 읽어주기(TTS)에서 기본 엔진의 **한국어 음성 자료가 설치**돼 있는지 본다(삼성 TTS는 대개 기본으로 있음, Google 음성 엔진은 '음성 데이터 설치'에서 한국어를 받는다). 앱을 다시 열면 켜진다.

## 지키는 것

- 앱에 인터넷 권한이 없다(ML Kit가 끌어오는 것을 매니페스트에서 지움). 웹뷰는 우리 주소만 열고, 웹뷰의 Safe Browsing과 사용 통계 보내기를 끈다.
- 서류 글자를 로그·파일에 남기지 않는다(페이지의 콘솔 출력도 시스템 로그로 보내지 않는다). 오류는 종류(`failed`, `unavailable`, `unparsed`)만 돌려준다. 일정 파일만 캐시 폴더에 잠깐 쓰고, 캘린더 앱에서 돌아오면 지운다(그 전에 앱이 꺼졌으면 다음에 열 때 지운다).
- 화면에 `FLAG_SECURE`: 최근 앱 화면과 캡처에 결과가 남지 않는다.
- 웹뷰 원격 디버깅(`chrome://inspect`)을 페이지를 열기 전에 끈다(`WebView.setWebContentsDebuggingEnabled(false)`). 디버그 APK는 기본으로 켜져 USB로 이은 컴퓨터가 화면 속 서류 글을 볼 수 있기 때문이다. 에뮬레이터 이미지는 앱의 요청과 상관없이 켜 두므로 실제 갤럭시에서 확인해야 한다.
- 음성은 네트워크 음성(`isNetworkConnectionRequired`)과 설치 안 된 음성을 고르지 않는다.

## 알려진 한계

- 휴대폰의 어두운 화면 설정은 앱을 열 때 따른다. 앱을 연 채로 바꿀 때는 화면을 다시 만들지 않는다(다시 만들면 읽던 결과가 사라져서). 그때 페이지가 바로 따라 바뀌는지는 재지 않았다.
- 음성은 앱을 열 때 한 번 정한다(TTS 엔진의 답을 최대 3초 기다린 뒤 화면을 연다). 앱을 쓰는 중에 한국어 음성을 깔았다면 앱을 다시 연다. TalkBack과 앱 음성이 겹치는지는 실기기에서 볼 일이다(페이지 안내대로 화면낭독기를 쓰면 '앱 음성 자동 읽기'를 끈다).
- '사진 찍기'는 페이지 안 카메라를 쓴다. 카메라 권한을 거절했을 때 페이지가 쓰는 시스템 카메라 길(`capture` 입력)은 사진 고르기 화면으로 열린다(권한을 거절한 앱은 시스템 카메라 인텐트도 못 쓴다).
- Gemini Nano와 ML Kit의 한국어 인식 품질은 실제 지원 기기에서 재야 한다(에뮬레이터에는 모델이 없다).
