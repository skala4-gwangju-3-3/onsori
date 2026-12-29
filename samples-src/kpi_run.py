"""Run the KPI set against an analyze endpoint and write kpi.json.
Usage: python3 kpi_run.py <base_url> <kpi_images_dir> <out_json> [commit]   (commit: which one the endpoint runs)"""
import base64, io, json, statistics, sys, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from PIL import Image
from kpi_db import truth_id
base, idir, out = sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3])
truth = json.loads((idir / "truth.json").read_text())
runs = idir.parent / idir.name.replace("images", "runs"); runs.mkdir(exist_ok=True)

def post(name):
    im = Image.open(next(idir.glob(f"{name}.*"))).convert("RGB"); im.thumbnail((1600, 1600))
    buf = io.BytesIO(); im.save(buf, "JPEG", quality=85)
    body = json.dumps({"image": base64.b64encode(buf.getvalue()).decode(), "media_type": "image/jpeg"}).encode()
    req = urllib.request.Request(f"{base}/api/analyze", data=body, headers={"content-type": "application/json"})
    t = time.time()
    try:
        with urllib.request.urlopen(req, timeout=180) as r: code, d = r.status, json.load(r)
    except urllib.error.HTTPError as e: code, d = e.code, json.load(e)
    sec = time.time() - t
    (runs / f"{name}.json").write_text(json.dumps(d, ensure_ascii=False, indent=2))
    return name, code, d, sec

with ThreadPoolExecutor(3) as ex: results = list(ex.map(post, sorted(truth)))

rows, lat = [], []
fields = {"clear": {"total": 0, "correct": 0, "withheld": 0, "wrong_shown": 0}}
confident_wrong, shown_total = [], 0
for name, code, d, sec in results:
    t = truth[name]; lat.append(sec)
    row = {"image": name, "kind": t["kind"], "http": code, "latency_s": round(sec, 2), "status": d.get("status"),
           "scam": (d.get("scam") or {}).get("level"), "amount_shown": None, "due_shown": None,
           "truth_id": truth_id(t)}  # which answer this paper was held to, so kpi_db.py can tell a wrong truth.json
    if code == 200 and t["kind"] != "scam":
        shown = {"amount": d["amount"]["value"] if d["amount"]["certain"] else None,
                 "due": d["due"]["date"] if d["due"]["certain"] else None}
        row["amount_shown"], row["due_shown"] = shown["amount"], shown["due"]
        for f in ("amount", "due"):
            if shown[f] is not None:
                shown_total += 1
                if shown[f] != t[f]: confident_wrong.append(f"{name}.{f}: shown {shown[f]} vs truth {t[f]}")
            if t["kind"] == "clear":
                c = fields["clear"]; c["total"] += 1
                if shown[f] == t[f]: c["correct"] += 1
                elif shown[f] is None: c["withheld"] += 1
                else: c["wrong_shown"] += 1
        if t["kind"] == "clear" and t["due"] < "2026-11-23":
            row["overdue_flag"] = d["due"]["overdue"]
    rows.append(row)

def pct(a, b): return round(100 * a / b, 1) if b else None
deg = [r for r in rows if r["kind"] == "degraded"]; clear = [r for r in rows if r["kind"] == "clear"]
scams = [r for r in rows if r["kind"] == "scam"]; non_scam = [r for r in rows if r["kind"] != "scam"]
lat_sorted = sorted(lat)
kpi = {
  "run_at": time.strftime("%Y-%m-%d %H:%M:%S KST"), "endpoint": base, "model": "claude-sonnet-5-5",
  "commit": sys.argv[4] if len(sys.argv) > 4 else None,
  "n_images": len(rows), "note": "All images are synthetic (가상 견본). Latency = client POST of resized JPEG to response, 3 requests in parallel.",
  "field_accuracy_clear": {**fields["clear"], "accuracy_pct": pct(fields["clear"]["correct"], fields["clear"]["total"])},
  "confident_wrong": {"count": len(confident_wrong), "of_values_shown_as_certain": shown_total,
                      "rate_pct": pct(len(confident_wrong), shown_total), "cases": confident_wrong},
  "retake_recall_degraded": {"retake": sum(r["status"] == "retake" for r in deg), "of": len(deg), "pct": pct(sum(r["status"] == "retake" for r in deg), len(deg))},
  "false_retake_clear": {"retake": sum(r["status"] == "retake" for r in clear), "of": len(clear)},
  "scam_detection": {"high": sum(r["scam"] == "high" for r in scams), "of": len(scams),
                     "false_high_on_bills": sum(r["scam"] == "high" for r in non_scam)},
  "latency_s": {"p50": round(statistics.median(lat), 2), "p95": round(lat_sorted[min(len(lat_sorted) - 1, int(0.95 * len(lat_sorted) + 0.5) - 1)], 2), "max": round(max(lat), 2)},
  "rows": rows,
}
out.write_text(json.dumps(kpi, ensure_ascii=False, indent=2), encoding="utf-8")
print(json.dumps({k: v for k, v in kpi.items() if k != "rows"}, ensure_ascii=False, indent=1))
for r in rows: print(r)
