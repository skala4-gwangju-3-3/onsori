# 측정 결과 DB

프롬프트나 모델을 바꾸면 가상 서류로 실제 AI 시험을 다시 합니다. `samples-src/kpi_db.py`는 그 결과를 SQLite 파일 하나에 쌓고, 지난 시험보다 나빠진 서류를 찾아 줍니다. Python 3만 있으면 되고, 네트워크와 AI를 쓰지 않습니다.

**가상으로 만든 시험 서류만 넣습니다.** 서류마다 정답(`truth.json`)이 있어야 들어가고, 운영 서버와 연결하지 않습니다. 사용자의 사진과 결과는 저장하지 않습니다.

## 쓰는 법

```bash
python3 samples-src/kpi_db.py add kpi.db images/truth.json kpi.json --commit a9b6786
python3 samples-src/kpi_db.py list kpi.db
python3 samples-src/kpi_db.py compare kpi.db          # 가장 최근 두 번
python3 samples-src/kpi_db.py compare kpi.db 1 3      # 번호로 고르기(앞, 뒤)
```

- `kpi.json`은 `kpi_run.py`가 만든 파일이고, `truth.json`은 그때 쓴 이미지 폴더에 있습니다.
- 같은 파일을 두 번 넣어도 한 번만 들어갑니다. 커밋을 빼고 넣었으면 `--commit`을 붙여 다시 넣으면 채워집니다. 이미 적힌 커밋은 바뀌지 않습니다.
- 다른 시험의 `truth.json`을 주면 넣지 않습니다. `kpi_run.py`가 서류마다 그때 쓴 정답의 식별값(`truth_id`)을 `kpi.json`에 남기므로, 넣을 때 서류마다 맞춰 봅니다.
- 식별값이 없는 예전 `kpi.json`은 서류 이름과 종류, 맞은 값의 개수만 맞춰 볼 수 있습니다. 개수가 우연히 같은 다른 `truth.json`은 걸러 내지 못하므로, 넣을 때와 `list`·`compare`에서 다 확인하지 못했다고 알립니다.
- 이미 넣은 시험을 다른 정답으로 다시 넣으면 아무것도 바꾸지 않고, 정답이 다른 서류를 표로 보여 줍니다. 지금 준 정답이 맞으면 같은 명령 끝에 `--replace`를 붙입니다. 시험 번호와 결과는 그대로 두고 정답만 바꿉니다.
- 비교는 두 시험에 모두 있는 서류로만 합니다. 이름, 종류, 정답이 모두 같으면 같은 서류입니다. 한쪽에만 있는 서류와 이름은 같은데 정답이 다른 서류는 이름을 따로 보여 줍니다.
- `*.db`는 저장소에 올라가지 않습니다(`.gitignore`).

## 표 구조

```mermaid
erDiagram
  runs ||--o{ results : "시험 한 번"
  documents ||--o{ results : "서류 한 장"
  runs {
    INTEGER id PK
    TEXT digest UK "파일 지문. 같은 파일을 두 번 넣지 않게"
    TEXT commit_id "어느 커밋을 잰 것인지"
    TEXT model
    TEXT run_at "잰 때"
    TEXT endpoint "보낸 서버 주소"
    INTEGER truth_checked "서류별 정답을 다 맞춰 봤으면 1"
  }
  documents {
    INTEGER id PK
    TEXT name "c01, s01 ..."
    TEXT kind "clear, degraded, scam"
    INTEGER true_amount "정답 금액. 없는 서류는 NULL"
    TEXT true_due "정답 기한"
  }
  results {
    INTEGER run_id PK, FK
    INTEGER document_id PK, FK
    INTEGER http "응답 코드"
    REAL latency_s "걸린 시간(초)"
    TEXT status "ok, check, retake ..."
    TEXT scam "low, medium, high"
    INTEGER amount_shown "보여 준 금액"
    TEXT due_shown "보여 준 기한"
  }
```

- 정답은 `documents`에 한 번만 적습니다. 시험을 여러 번 해도 정답이 겹쳐 쌓이지 않습니다.
- 맞고 틀림은 저장하지 않고 `verdicts` 뷰가 그때그때 계산합니다. 기준을 고치면 예전 시험에도 똑같이 적용됩니다.

## 맞고 틀림의 기준

위에서부터 처음 맞는 줄로 정합니다.

| `verdict` | 뜻 | 조건 |
|---|---|---|
| `error` | 응답 오류 | 응답 코드가 200이 아님 |
| `missed_scam` | 놓친 사기 | 사기 문자인데 '주의'도 '위험'도 아님 |
| `false_alarm` | 잘못 울린 경고 | 사기 문자가 아닌데 '주의'나 '위험' |
| `wrong_value` | 틀린 숫자를 보여 줌 | 확실하다고 보여 준 금액이나 기한이 정답과 다름 |
| `no_retake` | 다시 찍으라고 하지 않음 | 흐리거나 잘린 서류인데 다시 찍기가 아님 |
| `false_retake` | 다시 찍으라고 함 | 잘 찍힌 서류인데 다시 찍기 |
| `withheld` | 값을 보여 주지 못함 | 잘 찍힌 서류의 금액이나 기한이 비어 있음 |
| `ok` | 맞음 | 나머지 |

사기 문자는 '주의'만 떠도 맞은 것으로 칩니다. '위험'에서 '주의'로 약해진 것은 비교 표의 "'위험'으로 잡은 사기" 줄에 나옵니다.

## 한계

- 같은 판을 다시 재도 AI의 답은 조금씩 다를 수 있습니다. 한 번씩 잰 두 시험의 차이만으로 나빠졌다고 단정하지 말고, 잡힌 서류를 다시 재 보세요.
- 걸린 시간은 `kpi_run.py`가 한 번에 3건씩 보낼 때 잰 값입니다. 사진을 고른 때부터 재는 README의 시간과 다릅니다.
