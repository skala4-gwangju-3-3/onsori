"""Render synthetic sample documents (가상 견본) to PNG.

Usage: python3 render.py <out_dir> [YYYY-MM]

YYYY-MM is the month the deadlines fall in. Default: three months after today,
so the in-app samples never show an already-passed deadline. Re-render before
that month arrives (the 12/7 finals samples had expired by the event).
"""
import sys
from datetime import date
from pathlib import Path
from playwright.sync_api import sync_playwright

OUT = Path(sys.argv[1])


def shift(y, m, k):
    """(year, month) moved by k months."""
    n = y * 12 + (m - 1) + k
    return n // 12, n % 12 + 1


if len(sys.argv) > 2:
    TY, TM = map(int, sys.argv[2].split("-"))
else:
    t = date.today()
    TY, TM = shift(t.year, t.month, 3)
PY, PM = shift(TY, TM, -1)          # billing month
UY, UM = shift(TY, TM, -2)          # usage start month
AY, AM = shift(TY, TM, -4)          # arrears start
WEEK = "월화수목금토일"
SEASON = {12: "겨울", 1: "겨울", 2: "겨울", 3: "봄", 4: "봄", 5: "봄",
          6: "여름", 7: "여름", 8: "여름", 9: "가을", 10: "가을", 11: "가을"}
VARS = {
    "@ELEC_MONTH@": f"{PY}년 {PM}월분",
    "@ELEC_PERIOD@": f"{UY}.{UM:02d}.15 ~ {PY}.{PM:02d}.14",
    "@ELEC_DUE@": f"{TY}년 {TM}월 10일",
    "@HEALTH_ARREARS@": f"{AY}년 {AM}월 ~ {UY}년 {UM}월",
    "@HEALTH_DUE@": f"{TY}. {TM:02d}. 05.",
    "@HEALTH_SEIZE@": f"{TY}년 {TM}월 20일",
    "@JOB_TITLE@": f"{TY} {SEASON[TM]}",
    "@JOB_DUE@": f"{TY}.{TM:02d}.03({WEEK[date(TY, TM, 3).weekday()]}) 18:00",
}


def fill(html):
    for k, v in VARS.items():
        html = html.replace(k, v)
    return html


BASE = """<!doctype html><html lang="ko"><meta charset="utf-8"><style>
body{margin:0;background:#fff;font-family:"Apple SD Gothic Neo","Noto Sans KR",sans-serif;color:#111}
.page{width:760px;padding:40px 44px;box-sizing:border-box;position:relative}
.mark{position:absolute;top:18px;right:24px;border:2px solid #c00;color:#c00;font-weight:700;padding:4px 10px;font-size:18px}
h1{font-size:30px;margin:0 0 6px} .sub{color:#444;margin:0 0 22px;font-size:16px}
table{width:100%;border-collapse:collapse;font-size:18px;margin:12px 0}
td{border:1px solid #999;padding:10px 12px} td:first-child{background:#f0f0f0;width:34%;font-weight:600}
.big{font-size:26px;font-weight:800} p{font-size:17px;line-height:1.6;margin:8px 0}
.small{font-size:14px;color:#555}
</style><body><div class="page">@@</div></body></html>"""

ELEC = """<div class="mark">가상 견본</div>
<h1>새빛에너지 전기요금 청구서</h1><p class="sub">@ELEC_MONTH@ · 가상 견본 (실제 기관 아님)</p>
<table>
<tr><td>고객명</td><td>김하늘</td></tr>
<tr><td>고객번호</td><td>01-2345-6789</td></tr>
<tr><td>사용 주소</td><td>가상시 새빛구 해오름로 12, 101동 1203호</td></tr>
<tr><td>사용 기간</td><td>@ELEC_PERIOD@ (312kWh)</td></tr>
<tr><td>청구 금액</td><td class="big">58,320원</td></tr>
<tr><td>납부 기한</td><td class="big">@ELEC_DUE@</td></tr>
<tr><td>납부 계좌</td><td>가상은행 123-456789-01-234 (예금주 새빛에너지)</td></tr>
</table>
<p>납부 기한이 지나면 연체료 1.5%가 더해집니다.</p>
<p>자동이체를 신청하면 매월 200원을 할인해 드립니다.</p>
<p>문의: 새빛에너지 고객센터 1600-0000 (평일 09:00~18:00)</p>
<p class="small">이 청구서는 시연용 가상 견본입니다.</p>"""

HEALTH = """<div class="mark">가상 견본</div>
<h1>보험료 체납 독촉 고지서</h1><p class="sub">한국건강보장공단(가상) 가상동부지사 · 가상 견본</p>
<table>
<tr><td>가입자</td><td>이도윤</td></tr>
<tr><td>주민등록번호</td><td>991231-1234567</td></tr>
<tr><td>체납 기간</td><td>@HEALTH_ARREARS@ (3개월)</td></tr>
<tr><td>체납 보험료</td><td class="big">126,540원</td></tr>
<tr><td>납부 기한</td><td class="big">@HEALTH_DUE@</td></tr>
<tr><td>납부 방법</td><td>가까운 은행 창구, 인터넷 지로, 고객센터 가상계좌 안내</td></tr>
</table>
<p>위 보험료가 아직 납부되지 않았습니다.</p>
<p><b>납부 기한까지 내지 않으면 @HEALTH_SEIZE@ 이후 재산 압류 절차를 진행할 수 있습니다.</b></p>
<p>형편이 어려우면 분할 납부를 신청할 수 있습니다.</p>
<p>문의: 가상동부지사 1577-0000</p>
<p class="small">이 고지서는 시연용 가상 견본입니다.</p>"""

SCAM = """<div class="mark">가상 견본</div>
<div style="background:#f3f3f3;border-radius:18px;padding:26px 28px;font-size:21px;line-height:1.7">
<p style="font-size:21px">[국제발신]</p>
<p style="font-size:21px">[우편물류센터] 고객님 앞으로 온 등기우편이 주소 불일치로 반송 처리될 예정입니다.</p>
<p style="font-size:21px">24시간 안에 재배송을 신청하지 않으면 우편물은 폐기됩니다.</p>
<p style="font-size:21px">재배송 신청 및 본인확인 수수료(1,200원) 결제: <u>http://dlv-kr.top/a8K2</u></p>
<p style="font-size:21px">문의 070-0000-1234</p>
</div>
<p class="small" style="margin-top:16px">이 문자는 시연용 가상 견본입니다.</p>"""

JOB = """<div style="background:#123a6b;color:#fff;padding:46px 44px;position:relative;margin:-40px -44px">
<div class="mark" style="color:#fff;border-color:#fff">가상 견본</div>
<p style="font-size:20px;margin:0 0 10px;opacity:.9">늘봄소프트(가상)</p>
<div style="font-size:52px;font-weight:900;line-height:1.15">@JOB_TITLE@<br>청년 인턴 모집</div>
<div style="font-size:24px;margin-top:26px;line-height:1.6">사무 보조 · 데이터 입력 3명<br>근무지 가상시 새빛구 · 주 5일</div>
<div style="background:#fff;color:#123a6b;font-size:30px;font-weight:900;padding:16px 20px;margin-top:30px;display:inline-block">접수 마감 @JOB_DUE@</div>
<div style="font-size:22px;margin-top:28px;line-height:1.7">지원 방법: 이력서를 이메일로 보내 주세요<br>recruit@example.com</div>
<div style="font-size:24px;font-weight:800;margin-top:24px">장애인 지원자 우대 · 면접 시 화면낭독기·보조기기 지원</div>
<div style="font-size:16px;margin-top:30px;opacity:.85">시연용 가상 견본 포스터입니다 · 문의 02-000-0000</div>
</div>"""

with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={"width": 760, "height": 900}, device_scale_factor=1.5)
    for name, html in [("1-electric", ELEC), ("2-health", HEALTH), ("3-delivery", SCAM), ("4-job", JOB)]:
        pg.set_content(BASE.replace("@@", fill(html)))
        pg.locator(".page").screenshot(path=str(OUT / f"{name}.png"))
    # 5: same bill, bottom cut off right through the amount row, and blurred
    pg.set_content(BASE.replace("@@", fill(ELEC)))
    pg.add_style_tag(content=".page{filter:blur(3.6px)}")
    box = pg.locator(".page").bounding_box()
    pg.screenshot(path=str(OUT / "5-blurry.png"),
                  clip={"x": box["x"], "y": box["y"], "width": box["width"], "height": 362})
    b.close()
print("ok", f"deadlines in {TY}-{TM:02d}")
