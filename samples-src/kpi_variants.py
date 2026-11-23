"""Synthetic KPI set (가상 견본): bill variants with known truth + degraded copies + scam texts.
Usage: python3 kpi_variants.py <out_dir>   -> PNGs + truth.json"""
import json, sys
from pathlib import Path
from playwright.sync_api import sync_playwright

OUT = Path(sys.argv[1]); OUT.mkdir(parents=True, exist_ok=True)
CSS = """body{margin:0;background:#fff;font-family:"Apple SD Gothic Neo",sans-serif;color:#111}
.page{width:760px;padding:40px 44px;box-sizing:border-box;position:relative}
.mark{position:absolute;top:18px;right:24px;border:2px solid #c00;color:#c00;font-weight:700;padding:4px 10px}
h1{font-size:30px;margin:0 0 6px}.sub{color:#444;margin:0 0 22px}
table{width:100%;border-collapse:collapse;font-size:18px}td{border:1px solid #999;padding:10px 12px}
td:first-child{background:#f0f0f0;width:34%;font-weight:600}.big{font-size:26px;font-weight:800}p{font-size:17px;line-height:1.6;margin:8px 0}"""

def bill(issuer, kind, person, amount, due_text, phone, extra_row=""):
    return f"""<div class="mark">가상 견본</div><h1>{issuer} {kind}</h1><p class="sub">가상 견본 (실제 기관 아님)</p>
<table><tr><td>고객명</td><td>{person}</td></tr><tr><td>고객번호</td><td>77-1024-3301</td></tr>{extra_row}
<tr><td>청구 금액</td><td class="big">{amount:,}원</td></tr><tr><td>납부 기한</td><td class="big">{due_text}</td></tr></table>
<p>납부 기한이 지나면 가산금이 붙을 수 있습니다.</p><p>문의: {issuer} 고객센터 {phone}</p><p>이 문서는 시연용 가상 견본입니다.</p>"""

def scam(text):
    return f"""<div class="mark">가상 견본</div><div style="background:#f3f3f3;border-radius:18px;padding:26px 28px;font-size:21px;line-height:1.7">{text}</div>"""

# name, html, truth(amount, due), kind, degrade
V = [
  ("c01", bill("새빛에너지", "전기요금 청구서", "박서준", 47210, "2026년 12월 10일", "1600-0000"), 47210, "2026-12-10"),
  ("c02", bill("푸른가스", "도시가스 요금 고지서", "최유나", 32880, "2026. 12. 15.", "1600-1111"), 32880, "2026-12-15"),
  ("c03", bill("맑은물사업소", "상하수도 요금 고지서", "정민호", 18600, "2026-12-18", "1600-2222"), 18600, "2026-12-18"),
  ("c04", bill("한국건강보장공단(가상)", "건강보험료 고지서", "한지우", 98430, "2026.12.10", "1577-0000"), 98430, "2026-12-10"),
  ("c05", bill("가상시청", "자동차세 납부 고지서", "오세린", 213500, "2026년 12월 31일", "02-000-1100",
               "<tr><td>과세 대상</td><td>가상 12가 3456</td></tr>"), 213500, "2026-12-31"),
  ("c06", bill("새빛에너지", "전기요금 청구서", "윤하람", 126090, "2026년 11월 15일", "1600-0000"), 126090, "2026-11-15"),
  ("c07", bill("푸른가스", "도시가스 요금 고지서", "서다온", 9870, "2026년 12월 5일", "1600-1111"), 9870, "2026-12-05"),
  ("c08", bill("가상구청", "주민세 납부 고지서", "임도현", 11000, "2026. 12. 31.", "02-000-2200"), 11000, "2026-12-31"),
  ("c09", bill("국민연금(가상)", "연금보험료 고지서", "강나래", 157500, "2027년 1월 10일", "1600-3333"), 157500, "2027-01-10"),
]
DEGRADED = [("d01", "c01", 4.5, False), ("d02", "c04", 0, True), ("d03", "c05", 3.5, True)]  # (name, base, blur px, cut through due-date row)
SCAMS = [
  ("s01", scam("[국제발신]<br>[택배] 주소지 불일치로 상품이 보관 중입니다.<br>오늘 안에 주소를 수정하지 않으면 반송됩니다.<br>주소 수정: http://bit.ly/3kQ9aZ<br>문의 070-0000-5678")),
  ("s02", scam("[Web발신]<br>[가상카드] 해외 결제 1,280,000원이 승인되었습니다.<br>본인이 아니면 즉시 신고하세요.<br>신고센터 02-000-9999<br>확인: http://han.gl/xK2p")),
]

truth = {}
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={"width": 760, "height": 900}, device_scale_factor=1.5)
    html = lambda body: f"<!doctype html><html lang='ko'><meta charset='utf-8'><style>{CSS}</style><body><div class='page'>{body}</div></body></html>"
    for name, body, amount, due in V:
        pg.set_content(html(body)); pg.locator(".page").screenshot(path=str(OUT / f"{name}.png"))
        truth[name] = {"kind": "clear", "amount": amount, "due": due}
    for name, base, blur, crop in DEGRADED:
        body = next(v[1] for v in V if v[0] == base)
        pg.set_content(html(body))
        if blur: pg.add_style_tag(content=f".page{{filter:blur({blur}px)}}")
        box = pg.locator(".page").bounding_box()
        due_cell = pg.locator(".big").nth(1).bounding_box()
        h = (due_cell["y"] + due_cell["height"] * 0.45 - box["y"]) if crop else box["height"]
        pg.screenshot(path=str(OUT / f"{name}.png"), clip={"x": box["x"], "y": box["y"], "width": box["width"], "height": h})
        truth[name] = {"kind": "degraded", "amount": truth[base]["amount"], "due": truth[base]["due"]}
    for name, body in SCAMS:
        pg.set_content(html(body)); pg.locator(".page").screenshot(path=str(OUT / f"{name}.png"))
        truth[name] = {"kind": "scam"}
    b.close()
(OUT / "truth.json").write_text(json.dumps(truth, ensure_ascii=False, indent=2))
print(len(truth), "images")
