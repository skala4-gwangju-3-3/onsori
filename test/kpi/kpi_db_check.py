#!/usr/bin/env python3
"""samples-src/kpi_db.py 검사. 네트워크와 AI를 쓰지 않고, 설치할 패키지도 없다.
실행:  python3 test/kpi/kpi_db_check.py     통과하면 끝 코드 0"""
import contextlib, io, json, sqlite3, sys, tempfile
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


def right(name):
    """그 서류를 맞게 읽었을 때 kpi_run.py가 남기는 줄"""
    t = TRUTH[name]
    row = {"image": name, "kind": t["kind"], "http": 200, "latency_s": 5.0, "status": "ok", "scam": "low", "amount_shown": None, "due_shown": None}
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
        code, _, err = add("a.json", kpi("2026-12-14 10:00:00 KST"), truth="bad.json")
        assert code != 0 and "truth.json" in err, err
        assert rows("SELECT (SELECT count(*) FROM runs) + (SELECT count(*) FROM documents) + (SELECT count(*) FROM results)") == [(0,)]
print("kpi db truth guard ok")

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
