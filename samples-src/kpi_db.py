"""Keep the results of kpi_run.py in one SQLite file and compare two runs. No network, no AI, no packages.
Usage: python3 kpi_db.py add <db> <truth.json> <kpi.json> [--commit <id>] [--replace]
       python3 kpi_db.py list <db>
       python3 kpi_db.py compare <db> [<run> <run>]      -> without numbers: the two latest runs
Synthetic test papers only (가상 견본): every paper needs its right answer in truth.json, and nothing here talks to the live server."""
import argparse, contextlib, hashlib, json, sqlite3, statistics, sys, unicodedata
from pathlib import Path

# Only what was measured is stored. Right or wrong is worked out by the view, so a changed rule also applies to old runs.
SCHEMA = """
CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY,
  digest TEXT NOT NULL UNIQUE,              -- fingerprint of the kpi.json: the same file is stored once
  commit_id TEXT,
  model TEXT NOT NULL,
  run_at TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  truth_checked INTEGER NOT NULL DEFAULT 0  -- 1: the kpi.json names the answer of every paper, and truth.json gave the same ones
);
CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('clear', 'degraded', 'scam')),
  true_amount INTEGER,
  true_due TEXT
);
-- NULL never equals NULL in a UNIQUE rule, so a paper without an amount would be stored again on every run
CREATE UNIQUE INDEX IF NOT EXISTS one_document ON documents (name, kind, ifnull(true_amount, -1), ifnull(true_due, ''));
CREATE TABLE IF NOT EXISTS results (
  run_id INTEGER NOT NULL REFERENCES runs (id),
  document_id INTEGER NOT NULL REFERENCES documents (id),
  http INTEGER NOT NULL,
  latency_s REAL NOT NULL,
  status TEXT,
  scam TEXT,
  amount_shown INTEGER,
  due_shown TEXT,
  PRIMARY KEY (run_id, document_id)
);
"""
VIEW = """
DROP VIEW IF EXISTS verdicts;
CREATE VIEW verdicts AS
SELECT r.*, d.name, d.kind, d.true_amount, d.true_due,
  CASE
    WHEN r.http <> 200 THEN 'error'
    WHEN d.kind = 'scam' THEN CASE WHEN r.scam IN ('medium', 'high') THEN 'ok' ELSE 'missed_scam' END
    WHEN r.scam IN ('medium', 'high') THEN 'false_alarm'
    WHEN (r.amount_shown IS NOT NULL AND r.amount_shown IS NOT d.true_amount)
      OR (r.due_shown IS NOT NULL AND r.due_shown IS NOT d.true_due) THEN 'wrong_value'
    WHEN d.kind = 'degraded' THEN CASE WHEN r.status = 'retake' THEN 'ok' ELSE 'no_retake' END
    WHEN r.status = 'retake' THEN 'false_retake'
    WHEN r.amount_shown IS NOT d.true_amount OR r.due_shown IS NOT d.true_due THEN 'withheld'
    ELSE 'ok'
  END AS verdict
FROM results r JOIN documents d ON d.id = r.document_id;
"""
VERDICT = {"ok": "맞음", "wrong_value": "틀린 숫자를 보여 줌", "withheld": "값을 보여 주지 못함", "false_retake": "잘 찍힌 서류인데 다시 찍으라고 함",
           "no_retake": "흐린 서류인데 다시 찍으라고 하지 않음", "missed_scam": "놓친 사기", "false_alarm": "잘못 울린 경고", "error": "응답 오류"}
KIND = {"clear": "잘 찍힌 서류", "degraded": "흐리거나 잘린 서류", "scam": "사기 문자"}


@contextlib.contextmanager
def opened(path):
    db = sqlite3.connect(path)
    try:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys = ON")
        db.executescript(SCHEMA)
        if "truth_checked" not in [c["name"] for c in db.execute("PRAGMA table_info(runs)")]:  # a file made before this column
            db.execute("ALTER TABLE runs ADD COLUMN truth_checked INTEGER NOT NULL DEFAULT 0")
        db.executescript(VIEW)
        with db: yield db  # all or nothing
    finally: db.close()


def table(head, rows):
    """A Markdown table; Korean letters take two columns on the screen"""
    rows = [[str(c) for c in r] for r in [head, *rows]]
    wide = lambda s: sum(2 if unicodedata.east_asian_width(c) in "WF" else 1 for c in s)
    size = [max(wide(r[i]) for r in rows) for i in range(len(head))]
    line = lambda r: "| " + " | ".join(c + " " * (n - wide(c)) for c, n in zip(r, size)) + " |"
    return "\n".join([line(rows[0]), "|" + "|".join("-" * (n + 2) for n in size) + "|", *map(line, rows[1:])])


def truth_id(t):
    """Names the right answer of one paper. kpi_run.py writes it next to each result"""
    return hashlib.sha256(json.dumps([t["kind"], t.get("amount"), t.get("due")]).encode()).hexdigest()[:16]


def answer(amount, due): return ", ".join(x for x in (amount is not None and f"{amount:,}원", due) if x)


def check_truth(truth, kpi):
    """Stop when truth.json is not the one this run was measured with: right answers would turn into wrong ones.
    True when every paper's answer was checked, False for an older kpi.json that does not name them"""
    rows, wrong = kpi["rows"], "이 시험의 truth.json이 아닙니다."
    strange = [r["image"] for r in rows if truth.get(r["image"], {}).get("kind") != r["kind"]]
    if strange: sys.exit(f"{wrong} 없거나 종류가 다른 서류: {', '.join(strange)}")
    other = [r["image"] for r in rows if r.get("truth_id") and r["truth_id"] != truth_id(truth[r["image"]])]
    if other: sys.exit(f"{wrong} 시험할 때와 정답이 다른 서류: {', '.join(other)}")
    # all that an older kpi.json can be held to is the count kpi_run.py wrote down
    right = sum(r[f + "_shown"] == truth[r["image"]][f] for r in rows if r["kind"] == "clear" and r["http"] == 200 for f in ("amount", "due"))
    if right != kpi["field_accuracy_clear"]["correct"]:
        sys.exit(f"{wrong} 맞은 값이 {right}개인데 시험에는 {kpi['field_accuracy_clear']['correct']}개로 적혀 있습니다")
    return all(r.get("truth_id") for r in rows)


def add(path, truth_path, kpi_path, commit, replace=False):
    truth, kpi = (json.loads(Path(p).read_text(encoding="utf-8")) for p in (truth_path, kpi_path))
    rows, commit = kpi["rows"], commit or kpi.get("commit")
    # the commit may be filled in later, so it is not part of what makes a file the same
    digest = hashlib.sha256(json.dumps({k: v for k, v in kpi.items() if k != "commit"}, sort_keys=True).encode()).hexdigest()
    with opened(path) as db:
        checked = check_truth(truth, kpi)
        old = db.execute("SELECT id FROM runs WHERE digest = ?", (digest,)).fetchone()
        if old:
            run = old["id"]
            # the same results, but are they held to the same answers?
            other = [(t["name"], answer(t["true_amount"], t["true_due"]), answer(truth[t["name"]].get("amount"), truth[t["name"]].get("due")))
                     for t in db.execute("SELECT * FROM verdicts WHERE run_id = ? ORDER BY name", (run,))
                     if truth_id(truth[t["name"]]) != truth_id({"kind": t["kind"], "amount": t["true_amount"], "due": t["true_due"]})]
            if other and not replace:
                sys.exit(f"{run}번으로 이미 넣은 시험인데, 그때 넣은 정답과 지금 준 truth.json의 정답이 다릅니다. 아무것도 바꾸지 않았습니다\n"
                         + table(["서류", "넣어 둔 정답", "지금 준 정답"], other)
                         + "\n지금 준 정답이 맞으면 같은 명령 끝에 --replace를 붙여 다시 넣으세요. 넣어 둔 정답이 맞으면 할 일이 없습니다")
            db.execute("UPDATE runs SET commit_id = ? WHERE id = ? AND commit_id IS NULL", (commit, run))
            if not other: return print(f"이미 있는 시험입니다: {run}번")
            db.execute("DELETE FROM results WHERE run_id = ?", (run,))
        else:
            run = db.execute("INSERT INTO runs (digest, commit_id, model, run_at, endpoint, truth_checked) VALUES (?, ?, ?, ?, ?, ?)",
                             (digest, commit, kpi["model"], kpi["run_at"], kpi["endpoint"], checked)).lastrowid
        for r in rows:
            t = truth[r["image"]]
            paper = (r["image"], r["kind"], t.get("amount"), t.get("due"))
            db.execute("INSERT OR IGNORE INTO documents (name, kind, true_amount, true_due) VALUES (?, ?, ?, ?)", paper)
            db.execute("""INSERT INTO results (run_id, document_id, http, latency_s, status, scam, amount_shown, due_shown)
                          SELECT ?, id, ?, ?, ?, ?, ?, ? FROM documents WHERE name = ? AND kind = ? AND true_amount IS ? AND true_due IS ?""",
                       (run, r["http"], r["latency_s"], r["status"], r["scam"], r["amount_shown"], r["due_shown"], *paper))
        if old:
            db.execute("DELETE FROM documents WHERE id NOT IN (SELECT document_id FROM results)")  # the wrong answers go too
            print(f"{run}번 시험의 정답을 바꿨습니다: {', '.join(name for name, *_ in other)}")
        else: print(f"{run}번 시험으로 넣었습니다: 서류 {len(rows)}장, 커밋 {commit or '모름(--commit으로 다시 넣으면 채웁니다)'}")
        if not checked:
            print("truth.json이 이 시험의 것인지 다 확인하지 못했습니다. 예전 kpi_run.py의 결과라 서류별 정답의 식별값이 없어, 맞은 값의 개수만 맞춰 보았습니다")


def label(run): return f"{run['id']}번 ({run['commit_id'] or '커밋 모름'}, {run['model']}, {run['run_at']})"


def show_list(path):
    with opened(path) as db:
        runs = db.execute("""SELECT runs.*, count(*) AS papers, sum(verdict = 'ok') AS good
                             FROM runs JOIN verdicts ON run_id = runs.id GROUP BY runs.id ORDER BY run_at, runs.id""").fetchall()
    print(table(["번호", "잰 때", "커밋", "모델", "맞은 서류", "정답 파일"],
                [(r["id"], r["run_at"], r["commit_id"] or "커밋 모름", r["model"], f"{r['good']}/{r['papers']}",
                  "확인함" if r["truth_checked"] else "확인하지 못함") for r in runs]))


def outcome(r):
    said = f"HTTP {r['http']}" if r["verdict"] == "error" else answer(r["amount_shown"], r["due_shown"])
    return VERDICT[r["verdict"]] + (f": {said}" if said else "")


def totals(rows):
    bills = [r for r in rows if r["kind"] != "scam"]; scams = [r for r in rows if r["kind"] == "scam"]
    share = lambda verdict, of: f"{sum(r['verdict'] == verdict for r in of)}/{len(of)}"
    sec = [r["latency_s"] for r in rows]
    return [("맞은 서류", share("ok", rows)), ("놓친 사기", share("missed_scam", scams)),
            ("'위험'으로 잡은 사기", f"{sum(r['scam'] == 'high' for r in scams)}/{len(scams)}"), ("잘못 울린 경고", share("false_alarm", bills)),
            ("틀린 숫자를 보여 줌", share("wrong_value", bills)), ("응답 오류", share("error", rows)),
            ("걸린 시간(초) 중앙", f"{statistics.median(sec):.2f}"), ("걸린 시간(초) 최대", f"{max(sec):.2f}")]


def compare(path, numbers):
    with opened(path) as db:
        runs = {r["id"]: r for r in db.execute("SELECT * FROM runs ORDER BY run_at, id")}
        if not numbers and len(runs) < 2: sys.exit("비교하려면 시험을 두 번 넣어야 합니다")
        missing = [n for n in numbers if n not in runs]
        if missing: sys.exit(f"없는 시험 번호: {', '.join(map(str, missing))}. list로 번호를 확인하세요")
        a, b = numbers or list(runs)[-2:]
        before, after = ({r["document_id"]: r for r in db.execute("SELECT * FROM verdicts WHERE run_id = ? ORDER BY name", (n,))} for n in (a, b))
    both = [(before[d], after[d]) for d in before if d in after]
    print(f"앞: {label(runs[a])}\n뒤: {label(runs[b])}")
    unsure = [f"{n}번" for n in dict.fromkeys((a, b)) if not runs[n]["truth_checked"]]
    if unsure: print(f"\n주의: {', '.join(unsure)}은 정답 파일이 그 시험의 것인지 다 확인하지 못한 예전 결과입니다. 정답이 잘못 들어갔으면 아래 비교도 틀립니다")
    if not both: sys.exit("두 시험에 모두 있는 서류가 없어 비교할 수 없습니다")

    old, new = zip(*both)
    print(f"\n두 시험에 모두 있는 서류 {len(both)}장\n" + table(["항목", "앞", "뒤"], [(k, x, y) for (k, x), (_, y) in zip(totals(old), totals(new))]))

    def papers(title, was_ok, is_ok):
        rows = [(x["name"], KIND[x["kind"]], outcome(x), outcome(y), KIND["scam"] if x["kind"] == "scam" else answer(x["true_amount"], x["true_due"]))
                for x, y in both if (x["verdict"] == "ok") == was_ok and (y["verdict"] == "ok") == is_ok]
        print(f"\n{title} {len(rows)}장\n" + table(["서류", "종류", "앞", "뒤", "정답"], rows) if rows else f"\n{title}가 없습니다")
    papers("맞았다가 틀린 서류", True, False)
    papers("틀렸다가 맞은 서류", False, True)
    papers("두 번 다 틀린 서류", False, False)

    only = [("앞", [r["name"] for d, r in before.items() if d not in after]), ("뒤", [r["name"] for d, r in after.items() if d not in before])]
    changed = [n for n in only[0][1] if n in only[1][1]]
    if changed:
        print(f"\n이름은 같은데 정답이 다른 서류 {len(changed)}장(위 비교에서 뺌)\n{', '.join(changed)}\n시험 서류를 새로 만들었거나, 둘 중 하나에 다른 시험의 truth.json을 넣은 것입니다")
    only = [(side, [n for n in names if n not in changed]) for side, names in only]
    count = sum(len(names) for _, names in only)
    if count: print(f"\n한쪽에만 있는 서류 {count}장(위 비교에서 뺌)\n" + "\n".join(f"{side} 시험에만: {', '.join(names)}" for side, names in only if names))


def main(argv=None):
    p = argparse.ArgumentParser(description="kpi_run.py의 시험 결과를 SQLite 파일 하나에 쌓고 두 시험을 비교합니다(가상 견본만)")
    sub = p.add_subparsers(dest="command", required=True)
    s = sub.add_parser("add", help="시험 결과 넣기. 같은 파일은 한 번만 들어갑니다")
    s.add_argument("db"); s.add_argument("truth"); s.add_argument("kpi"); s.add_argument("--commit", help="어느 커밋을 잰 것인지")
    s.add_argument("--replace", action="store_true", help="이미 넣은 시험의 정답을 지금 준 truth.json으로 바꿉니다")
    s = sub.add_parser("list", help="넣은 시험 보기"); s.add_argument("db")
    s = sub.add_parser("compare", help="두 시험 비교. 번호가 없으면 가장 최근 두 번"); s.add_argument("db"); s.add_argument("runs", nargs="*", type=int)
    a = p.parse_args(argv)
    if a.command == "add": return add(a.db, a.truth, a.kpi, a.commit, a.replace)
    if not Path(a.db).is_file(): sys.exit(f"없는 파일: {a.db}")
    if a.command == "list": return show_list(a.db)
    if len(a.runs) not in (0, 2): p.error("시험 번호는 두 개를 주거나 주지 않습니다")
    compare(a.db, a.runs)


if __name__ == "__main__": main()
