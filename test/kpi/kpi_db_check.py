#!/usr/bin/env python3
"""samples-src/kpi_db.py 검사. AI를 쓰지 않고 이 컴퓨터 밖으로 나가지 않으며, 설치할 패키지도 없다.
실행:  python3 test/kpi/kpi_db_check.py     통과하면 끝 코드 0"""
import base64, contextlib, hashlib, io, json, os, sqlite3, subprocess, sys, tempfile, threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "samples-src"))
import kpi_db  # noqa: E402

# 가상 서류의 정답. kpi_variants.py·photo_variants.py가 쓰는 truth.json과 같은 모양
TRUTH = {
    "c01": {"kind": "clear", "amount": 47210, "due": "2026-12-10"},
    "c02": {"kind": "clear", "amount": 32880, "due": "2026-12-15"},
    "c03": {"kind": "clear", "amount": 18600, "due": "2026-12-18"},
    "p12": {"kind": "clear", "amount": None, "due": "2026-12-03", "source": "4-job.png", "glare": False},  # 금액이 없는 채용공고
    "d01": {"kind": "degraded", "amount": 47210, "due": "2026-12-10"},
    "s01": {"kind": "scam"},
    "s02": {"kind": "scam"},
}


def truth_id(t):
    """kpi_run.py가 서류마다 남기는 정답의 식별값"""
    return hashlib.sha256(json.dumps([t["kind"], t.get("amount"), t.get("due")]).encode()).hexdigest()[:16]


def right(name):
    """그 서류를 맞게 읽었을 때 kpi_run.py가 남기는 줄"""
    t = TRUTH[name]
    row = {"image": name, "kind": t["kind"], "http": 200, "latency_s": 5.0, "status": "ok", "scam": "low", "amount_shown": None, "due_shown": None,
           "truth_id": truth_id(t)}
    if t["kind"] == "clear": row.update(amount_shown=t["amount"], due_shown=t["due"])
    if t["kind"] == "degraded": row["status"] = "retake"
    if t["kind"] == "scam": row["scam"] = "high"
    return row


def kpi(run_at, changes=None, names=TRUTH):
    """kpi_run.py가 쓰는 JSON 가운데 kpi_db.py가 읽는 부분. changes: 서류 이름 → 바꿀 값"""
    rows = [{**right(n), **(changes or {}).get(n, {})} for n in names]
    correct = sum(r[f + "_shown"] == TRUTH[r["image"]][f] for r in rows if r["kind"] == "clear" and r["http"] == 200 for f in ("amount", "due"))
    return {"run_at": run_at, "endpoint": "https://preview.example", "model": "claude-sonnet-5-5", "note": "가상 견본",
            "field_accuracy_clear": {"correct": correct}, "rows": rows}


def older(data):
    """식별값을 남기지 않던 예전 kpi_run.py의 결과"""
    return {**data, "rows": [{k: v for k, v in r.items() if k != "truth_id"} for r in data["rows"]]}


@contextlib.contextmanager
def workspace():
    with tempfile.TemporaryDirectory() as d:
        d = Path(d)
        (d / "truth.json").write_text(json.dumps(TRUTH), encoding="utf-8")

        def run(*args):
            out, err = io.StringIO(), io.StringIO()
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                try: code = kpi_db.main([str(a) for a in args]) or 0
                except SystemExit as e: code = e.code if isinstance(e.code, int) else (print(e.code, file=err) or 1)
            return code, out.getvalue(), err.getvalue()

        def add(name, data, *extra, truth="truth.json"):
            (d / name).write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
            return run("add", d / "kpi.db", d / truth, d / name, *extra)

        def rows(sql, *args):
            db = sqlite3.connect(d / "kpi.db")
            try: return db.execute(sql, args).fetchall()
            finally: db.close()
        yield d, run, add, rows


def section(text, title):
    """출력에서 제목으로 시작하는 묶음 하나"""
    found = [part for part in text.split("\n\n") if part.startswith(title)]
    assert len(found) == 1, (title, text)
    return found[0]


# ---- 넣기: 세 표에 나눠 담기고, 같은 파일은 두 번 넣어도 한 번 ----
with workspace() as (d, run, add, rows):
    first = kpi("2026-12-14 10:00:00 KST")
    code, out, err = add("a.json", first, "--commit", "a9b6786")
    assert code == 0, err
    counts = lambda: [rows(f"SELECT count(*) FROM {t}")[0][0] for t in ("runs", "documents", "results")]
    assert counts() == [1, 7, 7], counts()
    assert rows("SELECT commit_id, model, run_at, endpoint FROM runs") == [("a9b6786", "claude-sonnet-5-5", "2026-12-14 10:00:00 KST", "https://preview.example")]
    assert rows("SELECT name, kind, true_amount, true_due FROM documents WHERE name IN ('c01', 'p12', 's01') ORDER BY name") == [
        ("c01", "clear", 47210, "2026-12-10"), ("p12", "clear", None, "2026-12-03"), ("s01", "scam", None, None)]
    code, out, err = add("a.json", first, "--commit", "a9b6786")
    assert code == 0 and "이미" in out, out
    assert counts() == [1, 7, 7]
    # 이름과 줄바꿈만 다른 같은 결과도 한 번
    (d / "copy.json").write_text(json.dumps(first, indent=2), encoding="utf-8")
    code, out, _ = run("add", d / "kpi.db", d / "truth.json", d / "copy.json")
    assert code == 0 and "이미" in out and counts() == [1, 7, 7]
    # 서류는 다시 쓰고 시험과 결과만 늘어남. 금액이 없는 서류(NULL)도 겹치지 않음
    assert add("b.json", kpi("2026-12-20 10:00:00 KST"))[0] == 0
    assert counts() == [2, 7, 14], counts()
    # 커밋을 빼고 넣었으면 다시 넣으며 채울 수 있고, 적힌 커밋은 바꾸지 않음
    assert rows("SELECT commit_id FROM runs WHERE id = 2") == [(None,)]
    add("b.json", kpi("2026-12-20 10:00:00 KST"), "--commit", "ba4085f")
    add("b.json", kpi("2026-12-20 10:00:00 KST"), "--commit", "fffffff")
    assert rows("SELECT commit_id FROM runs ORDER BY id") == [("a9b6786",), ("ba4085f",)] and counts() == [2, 7, 14]
    # kpi_run.py가 커밋을 남긴 파일은 --commit 없이도 그 값을 씀
    add("c.json", {**kpi("2026-12-21 10:00:00 KST"), "commit": "3c0b207"})
    assert rows("SELECT commit_id FROM runs WHERE id = 3") == [("3c0b207",)]
    # 커밋만 나중에 적어 넣은 파일도 같은 시험
    add("c.json", kpi("2026-12-21 10:00:00 KST"))
    assert counts() == [3, 7, 21], counts()
    # 넣다가 멈추면 그 시험은 하나도 남지 않음(같은 서류가 두 번 든 파일)
    twice = kpi("2026-12-22 10:00:00 KST")
    try: add("d.json", {**twice, "rows": twice["rows"] + [right("s01")]})
    except sqlite3.IntegrityError: pass
    else: raise AssertionError("같은 서류가 두 번 들어감")
    assert counts() == [3, 7, 21], counts()
print("kpi db import ok")

# ---- 넣기: 정답 파일이 그 시험의 것이 아니면 아무것도 넣지 않음 ----
with workspace() as (d, run, add, rows):
    for bad in ({k: v for k, v in TRUTH.items() if k != "c02"}, {**TRUTH, "c02": {"kind": "scam"}}, {**TRUTH, "c02": {**TRUTH["c02"], "amount": 99999}}):
        (d / "bad.json").write_text(json.dumps(bad), encoding="utf-8")
        for data in (kpi("2026-12-14 10:00:00 KST"), older(kpi("2026-12-14 10:00:00 KST"))):
            code, _, err = add("a.json", data, truth="bad.json")
            assert code != 0 and "truth.json" in err, err
        assert rows("SELECT (SELECT count(*) FROM runs) + (SELECT count(*) FROM documents) + (SELECT count(*) FROM results)") == [(0,)]
print("kpi db truth guard ok")

# ---- 넣기: 맞은 값의 개수가 같아도 다른 정답 파일이면 넣지 않음 ----
FIRST = kpi("2026-12-14 10:00:00 KST")
WORSE = kpi("2026-12-20 10:00:00 KST", {"c02": {"amount_shown": 222}})
SAME_COUNT = {**TRUTH, "c01": {**TRUTH["c01"], "amount": 777}, "c02": {**TRUTH["c02"], "amount": 222}}  # c01은 틀리고 c02는 맞아 개수가 그대로
with workspace() as (d, run, add, rows):
    (d / "same_count.json").write_text(json.dumps(SAME_COUNT), encoding="utf-8")
    (d / "blurred.json").write_text(json.dumps({**TRUTH, "d01": {**TRUTH["d01"], "amount": 41210}}), encoding="utf-8")  # 흐린 서류는 개수에 들어가지 않음
    counts = lambda: [rows(f"SELECT count(*) FROM {t}")[0][0] for t in ("runs", "documents", "results")]
    add("a.json", FIRST)
    code, _, err = add("b.json", WORSE, truth="same_count.json")
    assert code != 0 and "truth.json" in err and "c01, c02" in err and "c03" not in err, err
    code, _, err = add("b.json", WORSE, truth="blurred.json")
    assert code != 0 and "d01" in err, err
    assert counts() == [1, 7, 7], counts()
    code, out, err = add("b.json", WORSE)
    assert code == 0 and "확인하지 못" not in out, (out, err)
    code, out, _ = run("compare", d / "kpi.db")
    assert "c02" in section(out, "맞았다가 틀린 서류 1장") and "확인하지 못" not in out and "정답이 다른" not in out, out
    # 이미 있는 시험이라도 다른 정답 파일이면 '이미 있다'며 넘어가지 않고, --replace로도 바꾸지 않음
    for extra in ([], ["--replace"], ["--commit", "ba4085f"]):
        code, out, err = add("b.json", WORSE, *extra, truth="same_count.json")
        assert code != 0 and "c01, c02" in err and "이미" not in out, (out, err)
    assert counts() == [2, 7, 14] and rows("SELECT commit_id FROM runs WHERE id = 2") == [(None,)]
print("kpi db answer ids ok")

# ---- 넣기: 식별값이 없는 예전 결과는 확인하지 못했다고 알리고, 정답을 잘못 넣었으면 고칠 수 있음 ----
with workspace() as (d, run, add, rows):
    (d / "same_count.json").write_text(json.dumps(SAME_COUNT), encoding="utf-8")
    counts = lambda: [rows(f"SELECT count(*) FROM {t}")[0][0] for t in ("runs", "documents", "results")]
    linked = lambda: rows("SELECT name, true_amount FROM verdicts WHERE run_id = 2 AND name IN ('c01', 'c02') ORDER BY name")
    add("a.json", FIRST)
    code, out, err = add("b.json", older(WORSE), truth="same_count.json")
    assert code == 0 and "확인하지 못" in out, (out, err)
    code, out, _ = run("list", d / "kpi.db")
    first, second = [l for l in out.splitlines() if "KST" in l]
    assert "확인하지 못함" not in first and "확인하지 못함" in second, out
    # 빠진 서류를 말없이 지나치지 않음
    code, out, _ = run("compare", d / "kpi.db")
    assert "2번" in section(out, "주의") and "1번" not in section(out, "주의"), out
    assert "c01, c02" in section(out, "이름은 같은데 정답이 다른 서류 2장") and "한쪽에만" not in out, out
    # 같은 입력은 그대로 한 번
    before = counts()
    code, out, _ = add("b.json", older(WORSE), truth="same_count.json")
    assert code == 0 and "이미" in out and counts() == before
    # 다른 정답을 주면 어느 서류가 어떻게 다른지와 고치는 법을 알리고, 아무것도 바꾸지 않음
    code, out, err = add("b.json", older(WORSE), "--commit", "ba4085f")
    assert code != 0 and "2번" in err and "--replace" in err and "이미" not in out, (out, err)
    assert all(x in err for x in ("c01", "777원", "47,210원", "c02", "222원", "32,880원")) and "c03" not in err, err
    assert counts() == before and linked() == [("c01", 777), ("c02", 222)] and rows("SELECT commit_id FROM runs WHERE id = 2") == [(None,)]
    # --replace: 번호와 개수는 그대로, 정답만 바뀌고 잘못된 정답은 남지 않음
    code, out, err = add("b.json", older(WORSE), "--commit", "ba4085f", "--replace")
    assert code == 0 and "2번" in out, (out, err)
    assert counts() == [2, 7, 14] and linked() == [("c01", 47210), ("c02", 32880)], (counts(), linked())
    assert rows("SELECT id, commit_id FROM runs") == [(1, None), (2, "ba4085f")]
    code, out, _ = run("compare", d / "kpi.db")
    assert "c02" in section(out, "맞았다가 틀린 서류 1장") and "정답이 다른" not in out, out
    code, out, _ = add("b.json", older(WORSE), "--replace")
    assert code == 0 and "이미" in out and counts() == [2, 7, 14]
    # 한 시험의 정답을 바꿔도 같은 서류를 쓰는 다른 시험은 그대로
    assert rows("SELECT count(*) FROM verdicts WHERE run_id = 1 AND verdict = 'ok'") == [(7,)]
print("kpi db answer conflict ok")

# ---- 식별값 칸이 생기기 전에 만든 DB도 열리고, 그 시험은 확인하지 못한 것으로 나옴 ----
with workspace() as (d, run, add, rows):
    db = sqlite3.connect(d / "kpi.db")
    db.executescript("""CREATE TABLE runs (id INTEGER PRIMARY KEY, digest TEXT NOT NULL UNIQUE, commit_id TEXT, model TEXT NOT NULL, run_at TEXT NOT NULL, endpoint TEXT NOT NULL);
        CREATE TABLE documents (id INTEGER PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, true_amount INTEGER, true_due TEXT);
        CREATE TABLE results (run_id INTEGER NOT NULL, document_id INTEGER NOT NULL, http INTEGER NOT NULL, latency_s REAL NOT NULL, status TEXT, scam TEXT, amount_shown INTEGER, due_shown TEXT, PRIMARY KEY (run_id, document_id));
        INSERT INTO runs VALUES (1, 'x', 'a9b6786', 'm', '2026-12-01 10:00:00 KST', 'e'); INSERT INTO documents VALUES (1, 's01', 'scam', NULL, NULL);
        INSERT INTO results VALUES (1, 1, 200, 5.0, 'ok', 'high', NULL, NULL);""")
    db.close()
    assert add("b.json", WORSE)[0] == 0
    code, out, err = run("list", d / "kpi.db")
    assert code == 0 and ["확인하지 못함" in l for l in out.splitlines() if "KST" in l] == [True, False], (out, err)
print("kpi db older file ok")

# ---- kpi_run.py: 서류마다 그때 쓴 정답의 식별값을 남김. 이 컴퓨터에 띄운 가짜 서버로 확인하고, 사진 읽기(Pillow)는 흉내만 냄 ----
FAKE_PIL = """class Picture:
    def __init__(self, path): self.data = open(path, 'rb').read()
    def convert(self, mode): return self
    def thumbnail(self, size): pass
    def save(self, out, *args, **kwargs): out.write(self.data)
class Image:
    open = staticmethod(Picture)
"""


class Answers(BaseHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        r = right(base64.b64decode(body["image"]).decode())
        said = json.dumps({"status": r["status"], "scam": {"level": r["scam"]}, "amount": {"value": r["amount_shown"], "certain": True},
                           "due": {"date": r["due_shown"], "certain": True, "overdue": False}}).encode()
        self.send_response(200); self.send_header("content-length", str(len(said))); self.end_headers(); self.wfile.write(said)

    def log_message(self, *args): pass


with workspace() as (d, run, add, rows):
    (d / "images").mkdir(); (d / "PIL.py").write_text(FAKE_PIL, encoding="utf-8")
    (d / "images/truth.json").write_text(json.dumps(TRUTH), encoding="utf-8")
    for n in TRUTH: (d / f"images/{n}.png").write_bytes(n.encode())
    server = HTTPServer(("127.0.0.1", 0), Answers); threading.Thread(target=server.serve_forever, daemon=True).start()
    done = subprocess.run([sys.executable, str(ROOT / "samples-src/kpi_run.py"), f"http://127.0.0.1:{server.server_port}", str(d / "images"), str(d / "real.json"), "ba4085f"],
                          capture_output=True, encoding="utf-8", timeout=60, env={**os.environ, "PYTHONPATH": str(d), "PYTHONIOENCODING": "utf-8", "PYTHONDONTWRITEBYTECODE": "1", "NO_PROXY": "*"})
    server.shutdown(); server.server_close()
    assert done.returncode == 0, done.stderr
    real = json.loads((d / "real.json").read_text(encoding="utf-8"))
    assert {r["image"]: r.get("truth_id") for r in real["rows"]} == {n: truth_id(t) for n, t in TRUTH.items()}, real["rows"]
    code, out, err = add("real.json", real)
    assert code == 0 and "확인하지 못" not in out, (out, err)
    assert rows("SELECT count(*) FROM verdicts WHERE verdict = 'ok'") == [(7,)]
print("kpi run answer ids ok")

# ---- 판정: 서류 종류마다 무엇이 맞은 것인지 ----
with workspace() as (d, run, add, rows):
    cases = [  # (서류, 바꿀 값, 판정)
        ("c01", {}, "ok"), ("p12", {}, "ok"), ("d01", {}, "ok"), ("s01", {}, "ok"), ("s01", {"scam": "medium"}, "ok"),
        ("c01", {"amount_shown": 47120}, "wrong_value"), ("c01", {"due_shown": "2026-12-01"}, "wrong_value"), ("p12", {"amount_shown": 5000}, "wrong_value"),
        ("d01", {"status": "ok", "amount_shown": 41210}, "wrong_value"),
        ("d01", {"amount_shown": 41210}, "wrong_value"), ("d01", {"amount_shown": 47210}, "ok"),
        ("c01", {"status": "check", "amount_shown": None}, "withheld"), ("c01", {"status": "check", "due_shown": None}, "withheld"),
        ("c01", {"status": "retake", "amount_shown": None, "due_shown": None}, "false_retake"),
        ("d01", {"status": "check"}, "no_retake"),
        ("s01", {"scam": "low"}, "missed_scam"), ("s01", {"scam": None}, "missed_scam"),
        ("c01", {"scam": "high", "amount_shown": None, "due_shown": None}, "false_alarm"), ("c01", {"scam": "medium", "amount_shown": None, "due_shown": None}, "false_alarm"),
        ("d01", {"scam": "high"}, "false_alarm"),
        ("c01", {"http": 502, "status": None, "scam": None, "amount_shown": None, "due_shown": None}, "error"),
        ("s01", {"http": 502, "status": None, "scam": None}, "error"),
    ]
    for i, (name, change, verdict) in enumerate(cases):
        code, _, err = add(f"{i}.json", kpi(f"2026-12-14 10:00:{i:02d} KST", {name: change}))
        assert code == 0, err
        got = rows("SELECT verdict FROM verdicts WHERE run_id = ? AND name = ?", i + 1, name)
        assert got == [(verdict,)], (name, change, got)
        assert rows("SELECT count(*) FROM verdicts WHERE run_id = ? AND verdict <> 'ok' AND name <> ?", i + 1, name) == [(0,)]
print("kpi db verdicts ok")

# ---- 비교: 일부러 틀리게 만든 서류가 잡힘 ----
with workspace() as (d, run, add, rows):
    add("a.json", kpi("2026-12-14 10:00:00 KST", {"c03": {"status": "check", "amount_shown": None}}), "--commit", "a9b6786")
    add("b.json", kpi("2026-12-20 10:00:00 KST", {
        "c02": {"amount_shown": 38220, "latency_s": 9.0}, "s02": {"scam": "low"}, "p12": {"scam": "medium", "due_shown": None}, "s01": {"scam": "medium"}}), "--commit", "ba4085f")
    code, out, err = run("compare", d / "kpi.db")
    assert code == 0, err
    assert "a9b6786" in out and "ba4085f" in out and out.index("a9b6786") < out.index("ba4085f")
    cell = lambda line: [c.strip() for c in line.strip().strip("|").split("|")]
    table = lambda text: [cell(l) for l in text.splitlines() if l.startswith("|")][2:]
    totals = {r[0]: r[1:] for r in table(section(out, "두 시험에 모두 있는 서류 7장"))}
    assert totals["맞은 서류"] == ["6/7", "4/7"], totals
    assert totals["놓친 사기"] == ["0/2", "1/2"] and totals["'위험'으로 잡은 사기"] == ["2/2", "0/2"], totals
    assert totals["잘못 울린 경고"] == ["0/5", "1/5"] and totals["틀린 숫자를 보여 줌"] == ["0/5", "1/5"], totals
    assert totals["응답 오류"] == ["0/7", "0/7"], totals
    assert totals["걸린 시간(초) 중앙"] == ["5.00", "5.00"] and totals["걸린 시간(초) 최대"] == ["5.00", "9.00"], totals
    worse = {r[0]: r[1:] for r in table(section(out, "맞았다가 틀린 서류 3장"))}
    assert set(worse) == {"c02", "s02", "p12"}, worse
    assert "38,220원" in worse["c02"][2] and "32,880원" in worse["c02"][3], worse
    assert "놓친 사기" in worse["s02"][2] and "잘못 울린 경고" in worse["p12"][2], worse
    assert "c03" in section(out, "틀렸다가 맞은 서류 1장")
    # 번호를 주면 그 순서로 비교
    code, out, _ = run("compare", d / "kpi.db", 2, 1)
    assert code == 0 and "c03" in section(out, "맞았다가 틀린 서류 1장") and "c02" in section(out, "틀렸다가 맞은 서류 3장")
    # 달라진 것이 없으면 없다고 말함
    code, out, _ = run("compare", d / "kpi.db", 1, 1)
    assert code == 0 and "맞았다가 틀린 서류가 없습니다" in out
    # 두 번 다 틀린 서류는 새로 나빠진 것이 아니지만 숨기지 않음
    add("c.json", kpi("2026-12-21 10:00:00 KST", {"s02": {"scam": "low"}}))
    code, out, _ = run("compare", d / "kpi.db", 2, 3)
    assert "맞았다가 틀린 서류가 없습니다" in out and "s02" in section(out, "두 번 다 틀린 서류 1장")
    code, out, _ = run("list", d / "kpi.db")
    assert code == 0 and [r[0] for r in table(out)] == ["1", "2", "3"] and "커밋 모름" in out, out
print("kpi db compare ok")

# ---- 비교: 최근 시험은 넣은 순서가 아니라 잰 때로 고르고, 겹치는 서류만 셈 ----
with workspace() as (d, run, add, rows):
    assert run("compare", d / "kpi.db")[0] != 0 and not (d / "kpi.db").exists()  # 없는 파일을 새로 만들지 않음
    add("new.json", kpi("2026-12-20 10:00:00 KST"), "--commit", "newnew1")
    code, _, err = run("compare", d / "kpi.db")
    assert code != 0 and "두 번" in err, err
    add("old.json", kpi("2026-12-14 10:00:00 KST", names=["c01", "c02", "s01"]), "--commit", "oldold1")
    code, out, _ = run("compare", d / "kpi.db")
    assert code == 0 and out.index("oldold1") < out.index("newnew1")
    totals = section(out, "두 시험에 모두 있는 서류 3장")
    assert "3/3" in totals and "7" not in totals.split("\n", 1)[1], totals
    only = section(out, "한쪽에만 있는 서류 4장")
    assert all(n in only for n in ("c03", "p12", "d01", "s02")), only
    code, _, err = run("compare", d / "kpi.db", 1, 9)
    assert code != 0 and "9" in err, err
print("kpi db run choice ok")
