# 온소리에 기여하기

처음 온 팀원이 이 문서만 보고 시험을 돌리고 PR까지 올릴 수 있게 적었습니다. 서비스 소개는 [README](README.md), 코드 구조는 [구조 문서](docs/ARCHITECTURE.md)에 있습니다.

## 1. 받아서 시험 돌리기

Git과 [Node 22](https://nodejs.org)가 필요합니다. `npm install`은 하지 않아도 됩니다.

```bash
git clone https://github.com/skala4-gwangju-3-3/onsori.git
cd onsori
npm test
```

마지막 줄에 `checks ok`가 나오고 오류 없이 끝나면 통과입니다. 중간의 `{"status":502, …}` 같은 줄은 실패 상황을 흉내 낸 검사의 로그라 정상입니다. 환경변수 `RATE_LIMIT_MAX`가 설정돼 있으면 요청 제한 검사가 실패하니 지우고 돌립니다.

## 2. 이슈에서 PR까지

1. **이슈 고르기.** 팀원은 [열린 이슈](https://github.com/skala4-gwangju-3-3/onsori/issues)에서 담당자와 참여 댓글이 없는 것을 골라 맡겠다는 댓글을 남깁니다.
2. **브랜치 만들기.** 최신 `main`에서 `종류/짧은-영어-이름`으로 만듭니다. 고침은 `fix/amount-units`, 새 기능은 `feat/lowvision-ux` 같은 모양입니다.

   ```bash
   git switch main
   git pull
   git switch -c fix/amount-units
   ```

3. **고치고 시험하기.** PR 전에 반드시 `npm test`를 돌립니다. 버그를 고쳤으면 고치기 전 코드에서 실패하는 검사를 `test/checks.mjs`에 더합니다. 화면(`public/`)을 고쳤으면 `npm run test:flow`(버튼을 눌러 보는 시험)와 `npm run test:layout`(글자 잘림)도 돌립니다. 준비물은 README의 [실행 방법](README.md#실행-방법)과 [화면 검증](README.md#화면-검증)에 있습니다. 윈도우에서 `python3`가 없다고 나오면 `package.json`에 적힌 명령을 `python3` 대신 `py`로 직접 돌립니다.
4. **문서 맞추기.** 동작이 바뀌면 README, 구조 문서, [변경 내역](docs/CHANGES_POST_CONTEST.md)도 같이 고칩니다. 구조 문서의 [확장할 때 주의](docs/ARCHITECTURE.md#확장할-때-주의)를 먼저 읽어 두면 안전합니다.
5. **PR 올리기.** `main`으로 보내고 양식을 채웁니다. 본문에 `Closes #이슈번호`를 적으면 합칠 때 이슈가 닫힙니다. PR을 올리면 GitHub Actions가 우분투와 윈도우에서 `npm test`를 다시 돌립니다. **`main`에 합치면 운영 사이트에 바로 배포되니**, 로컬에서 돌려 확인한 뒤에 합칩니다.

## 3. 실제 AI 시험은 먼저 정하고 돌리기

`npm test`, `test:flow`, `test:layout`은 AI를 부르지 않아 비용이 없습니다. 실제 서버로 사진을 보내는 시험(`vercel dev`에서 판독, `samples-src/kpi_run.py`)은 **한 장마다 Anthropic API 비용이 듭니다.**

- **언제:** 프롬프트, 출력 스키마, 모델을 바꿨을 때. 그 밖의 변경은 `npm test`로 충분합니다.
- **누구와:** 돌리기 전에 AI/DATA를 맡은 팀장(신주용)과 몇 장을 돌릴지 정합니다.
- **돌린 뒤:** 커밋, 날짜, 장수, 결과를 PR에 적습니다. 돌리지 않았으면 돌리지 않았다고 적습니다.

## 4. 올리면 안 되는 것

이 저장소는 **누구나 볼 수 있습니다.** 이슈, PR, 댓글, 화면 캡처, 견본, 시험 자료 어디에도 아래를 올리지 않습니다.

- 실제 고지서·안내문·문자의 사진이나 글
- 이름, 주소, 전화번호, 계좌번호 같은 개인정보
- API 키와 `.env` 파일

문제를 보여 줄 때는 `public/samples/`의 가상 견본이나 `samples-src/`로 만든 가상 서류를 씁니다. 실수로 올렸으면 지워도 기록에 남으니 바로 팀에 알리고, API 키라면 곧바로 폐기합니다.

## 5. `main`(웹)과 `ondevice`(앱)

| 브랜치 | 내용 |
| --- | --- |
| `main` | 웹. https://onsori.vercel.app 에 배포됩니다. |
| `ondevice` | 만들고 있는 아이폰·맥·갤럭시 앱. 사진을 서버로 보내지 않습니다. 웹과 같은 `public/`과 `api/analyze.js`를 빌드할 때 그대로 복사해 앱 안에서 돌립니다. |

그래서 `main`에서 고친 내용을 `ondevice`에 합치면 앱도 바뀝니다. `ondevice`의 `public/`에는 앱일 때만 문구를 바꾸는 코드(`window.onsoriOnDevice`)가 더 있으니, 합칠 때 지워지지 않게 합니다. 또 앱은 `api/`에서 `analyze.js` **한 파일만** 가져가므로, 파일 맨 위에 다른 파일을 부르는 `import`를 더하면 앱이 깨집니다. 필요하면 `handler` 안에서 불러옵니다.

`main`에 고친 내용을 `ondevice`에 언제 합칠지는 **아직 정하지 않았습니다.** 정해지면 여기에 적습니다. 그전에는 합치기 전에 팀에 먼저 물어봐 주세요.
