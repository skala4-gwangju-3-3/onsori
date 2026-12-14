#!/usr/bin/env python3
"""온소리 화면 잘림 검출기 (layout_check.py)

화면·창 크기·글자 크기·화면 색 조합마다 앱을 실제로 열어, 글자나 버튼이
  1 박스 안에서 잘림   2 가로 넘침   3 가려짐   4 겹침·작은 누름 영역   5 닿을 수 없음   6 글자 간격 키움에서만 생기는 1~5
인지 잰다. 'F'(참고)는 그 화면의 주된 버튼·값이 첫 화면에 없는 경우다(스크롤로는 닿는다).

실행:  python3 layout_check.py --base <저장소 또는 public 폴더> [--out layout_out] [--quick] [--jobs 8]
       [--engine c,w] [--only <조건 이름 일부>] [--responses <저장 응답 폴더> ...] [--no-shots]
결과:  <out>/findings.json (같은 입력이면 같은 내용), <out>/shots/*.png (문제 자리에 분홍 테두리)
끝 코드: '고칠 것' 등급이 하나라도 있거나 멈춘 조건이 있으면 1, 없으면 0. '참고' 등급(F 첫 화면, 안쪽 스크롤 상자)은 세지 않는다.
        --allow <전에 만든 findings.json> 을 주면 기준이 바뀐다: 거기 없던 (문제, 조건) 쌍이 하나라도 새로 생기면 1 (참고 등급도 넓어지면 잡힌다).

필요한 것: Python 3 + playwright(Chromium·WebKit). 쓸 브라우저를 띄우지 못하면 시작하기 전에 까닭을 말하고 끝 코드 2로 끝난다. 네트워크는 쓰지 않는다: 판독 요청은 가로채 아래 FIXTURES 를 돌려준다.
시각은 고정하고(오늘 = 응답의 today), 음성·카메라·클립보드는 가짜로 바꾼다. 글꼴은 그 컴퓨터의 시스템 글꼴이라
다른 운영체제에서는 건수가 조금 다를 수 있다(같은 컴퓨터에서는 같다).
"""
import argparse, concurrent.futures, copy, hashlib, json, re, sys, threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

# ---------------------------------------------------------------- 시험 자료(가상 서류) ----
T = '2026-12-14'
OK = {
    'status': 'ok', 'retake_hint': None, 'today': T, 'doc_type': '공과금 고지서', 'sender': '한빛전력공사(가상)',
    'summary': '한빛전력공사에서 보낸 12월 전기요금 고지서예요.',
    'actions': ['2027년 3월 10일까지 전기요금 58,320원을 내세요.', '자동이체를 신청하면 다음 달부터 따로 내지 않아도 돼요.', '궁금한 점은 고객센터 1588-0000으로 문의하세요.'],
    'due': {'date': '2027-03-10', 'quote': '납부기한 2027.03.10', 'certain': True, 'dday': 86, 'overdue': False},
    'amount': {'value': 58320, 'quote': '58,320원', 'certain': True}, 'phone': '1588-0000',
    'how_to': '가까운 은행 창구, 인터넷 지로, 가상계좌로 낼 수 있어요.', 'disability_note': None,
    'scam': {'level': 'low', 'reasons': [], 'advice': None}, 'sensitive': [],
    'inquiry_message': '안녕하세요. 저는 시각장애가 있어 고지서를 직접 확인하기 어렵습니다. 금액과 납부 기한, 납부 방법을 문자로 다시 안내해 주시면 감사하겠습니다.',
    'checks': ['금액: 사진 속 글자와 숫자가 맞아요.', '기한: 사진 속 날짜와 맞아요.'],
    'verify': {'amount': {'quote': True, 'twice': True}, 'due': {'quote': True, 'twice': True}, 'phone': {'quote': True}},
}
UNSURE = {'due': {'date': None, 'quote': None, 'certain': False, 'dday': None, 'overdue': False}, 'amount': {'value': None, 'quote': None, 'certain': False}, 'verify': {}}
LONGWORD = '국민건강보험공단장기요양보험료체납처분유예신청서접수확인및분할납부승인통지서'  # 띄어쓰기 없는 37자
URL = 'https://www.example-gov-service.go.kr/minwon/payment/confirm/very-long-path-segment/2026/12/notice?id=ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789&ref=sms'


def fx(**over):
    d = copy.deepcopy(OK); d.update(copy.deepcopy(over)); return d


FIXTURES = {
    'ok': fx(),
    'tomorrow': fx(due={'date': '2026-12-15', 'quote': '납부기한 2026.12.15', 'certain': True, 'dday': 1, 'overdue': False}),
    'overdue': fx(due={'date': '2026-12-05', 'quote': '납부기한 2026.12.05', 'certain': True, 'dday': -9, 'overdue': True}),
    'unsure': fx(**UNSURE),
    'job': fx(doc_type='채용공고', sender='가상복지재단', amount={'value': None, 'quote': None, 'certain': True}, phone='02-000-0000',
              disability_note='장애인 우대. 장애인 등록증 사본을 함께 내면 서류 전형에서 가산점을 받아요.', summary='가상복지재단에서 사무 보조 직원을 뽑는 공고예요.'),
    'caution': fx(scam={'level': 'medium', 'reasons': ['보낸 곳을 확인하기 어려워요.'], 'advice': '공식 번호로 확인하세요.'}),
    'danger': fx(scam={'level': 'high', 'reasons': ['링크를 누르라고 해요.'], 'advice': '누르지 마세요.'}),
    'danger-retake': fx(status='retake', retake_hint='글자가 흐려요.', scam={'level': 'high', 'reasons': ['링크'], 'advice': ''}),
    'none': fx(status='none', retake_hint='서류나 문자를 화면에 가득 차게 다시 찍어 주세요.', doc_type='기타', sender='', summary='', actions=[], phone=None, how_to=None, inquiry_message=None, checks=[], verify={},
               due={'date': None, 'quote': None, 'certain': True, 'dday': None, 'overdue': False}, amount={'value': None, 'quote': None, 'certain': True}),
    'retake': fx(status='retake', retake_hint='사진이 흐리고 오른쪽이 잘려서 금액과 기한을 읽지 못했어요. 밝은 곳에서 서류 전체가 보이게 다시 찍어 주세요.',
                 actions=['밝은 곳에서 서류 전체가 화면에 들어오게 다시 찍어 주세요.'], phone=None, how_to=None, inquiry_message=None, **UNSURE),
    'check': fx(status='check', retake_hint='금액이 서류의 다른 곳에 적힌 숫자와 달라요. 내기 전에 기관에 금액을 확인해 주세요.', amount={'value': None, 'quote': None, 'certain': False}),
    # 일부러 만든 극단값: 긴 보낸 곳, 12,345,678,900원, 띄어쓰기 없는 긴 낱말, 긴 URL, 할 일 10개, 긴 전화번호
    'extreme': fx(doc_type='세금·보험료', sender=LONGWORD + ' ' + '한국건강보장공단(가상) 가상특별자치도 가상동부광역지사 장기요양운영센터 고객지원부',
                  summary=LONGWORD + '를 보냈어요. ' + URL + ' 에서 확인하라고 적혀 있어요.',
                  actions=['2027년 12월 25일까지 12,345,678,900원을 내세요.', LONGWORD + '를 준비하세요.', URL + ' 주소는 누르지 말고 공식 누리집에서 확인하세요.',
                           '문의는 0507-1234-5678 또는 +82-2-1234-5678로 하세요.', 'Electronic-Payment-Confirmation-Number ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789를 적어 두세요.']
                  + [f'{i}번째 할 일이에요. 기한이 지나면 가산금 1,234,567원이 붙으니 미리 준비해 두세요.' for i in range(6, 11)],
                  due={'date': '2027-12-25', 'quote': '납부기한 2027.12.25', 'certain': True, 'dday': 376, 'overdue': False},
                  amount={'value': 12345678900, 'quote': '12,345,678,900원', 'certain': True}, phone='0507-1234-5678',
                  how_to=URL + ' 또는 가까운 은행 창구, 인터넷 지로, 가상계좌(가상은행 123-456-789012-34)로 낼 수 있어요.',
                  disability_note='장애인 감면 신청서를 내면 보험료를 줄여 줘요. ' + LONGWORD,
                  inquiry_message='안녕하세요. ' + LONGWORD + ' 건으로 문의드립니다. ' + URL + ' 금액 12,345,678,900원과 기한을 문자로 다시 안내해 주세요. ' * 2,
                  checks=['금액: 사진 속 글자와 숫자가 맞아요. ' + LONGWORD, '기한: 사진 속 날짜와 맞아요.', '전화번호: 사진 속 번호와 맞아요.', '두 번 읽어 같은 값이 나왔어요.']),
}
OPEN_ALL = ('ok', 'extreme', 'danger', 'retake')  # 이 결과들은 읽기 멈춤 줄·문의 문자 상자·확인 내역까지 펼쳐서 한 번 더 잰다
LONG_ERROR = '요청이 너무 많아요. 10분쯤 뒤에 다시 해 주세요. 같은 사진을 여러 번 보내면 더 오래 기다려야 할 수 있어요.'
HINTS = [('dark', '너무 어두워요. 밝은 곳으로 옮겨 주세요'), ('none', '서류를 찾지 못했어요. 휴대폰을 서류 위로 가져가 주세요'), ('far', '조금 멀리 들어 주세요'),
         ('near', '조금 더 가까이 가져가 주세요'), ('blur', '흔들렸어요. 잠시 멈춰 주세요'), ('ok', '좋아요. 그대로 있어 주세요'),
         ('cut-lt', '휴대폰을 왼쪽 위쪽으로 옮겨 주세요'), ('cut-rb', '휴대폰을 오른쪽 아래쪽으로 옮겨 주세요'), ('cut-l', '휴대폰을 왼쪽으로 옮겨 주세요'),
         ('cut-t', '휴대폰을 위쪽으로 밀어 주세요'), ('cut-b', '휴대폰을 아래쪽으로 내려 주세요')]
STATUS_LINE = '화면을 벗어나서 사진을 보내지 않았어요. 다시 해 주세요.'
FIRST = {'home': ['#shoot'], 'consent': ['#b-consent-yes'], 'loading': ['#b-cancel'], 'camera': ['#cam-cancel', '#cam-shot, #cam-fallback'],
         'result': ['#glance-due .value, #glance-due .unsure', '#glance-amount .value, #glance-amount .unsure', '#actions li']}

# ---------------------------------------------------------------- 조건(표본 설계) ----
PHONES = [('se', 375, 667), ('i15', 393, 852), ('promax', 440, 956), ('s24', 360, 780), ('a', 360, 800), ('fold-closed', 344, 882), ('fold-open', 690, 830), ('tablet', 768, 1024)]
VP = {n: (w, h) for n, w, h in PHONES}
VP.update({n + '-land': (h, w) for n, w, h in PHONES})
VP.update({
    'reflow': (320, 256),                                    # WCAG 1.4.10: 1280×1024 를 400% 확대
    'se-bars': (375, 548), 'se-land-bars': (667, 331), 's24-land-bars': (780, 304),  # 브라우저 막대가 차지한 뒤의 실제 창
    'se-zoomed': (320, 568), 'se-zoomed-bars': (320, 454), 'i15-zoomed': (320, 693),  # 아이폰 '디스플레이 확대'(저시력 사용자가 흔히 켠다): 폭 320
    'fold-old': (280, 653),                                  # 갤럭시 Z 폴드 2·3 의 바깥 화면
    'i15@200': (196, 426), 'i15-land@200': (426, 196), 's24@200': (180, 390),          # 휴대폰에서 브라우저 확대 200%
    'i15@300': (131, 284), 'i15-land@300': (284, 131),       # 확대 300%(보장 밖, 참고)
    'low144': (320, 144),                                    # 화면 평가 10번의 조건(뿌리 글꼴 48px 와 함께, 보장 밖)
})
BEYOND = {'i15@300', 'i15-land@300', 'low144'}  # 여기서 나온 것은 따로 센다
RISK = ['reflow', 'fold-closed', 's24', 'se-land', 's24-land', 'i15']
TIGHT = ['reflow', 's24', 'fold-closed', 'se-land', 's24-land', 'se-land-bars', 'i15@200', 'i15-land@200', 's24@200', 'se-zoomed-bars', 'fold-old']
WK = ['se', 'i15', 'promax', 'se-land', 'i15-land', 'reflow', 'i15@200', 'i15-land@200', 'se-bars', 'se-land-bars', 'tablet', 'fold-open', 'se-zoomed', 'se-zoomed-bars']
QUICK = [('c', 'reflow', 'xlarge'), ('c', 's24', 'xlarge'), ('c', 'se-zoomed-bars', 'xlarge'), ('c', 'i15', 'normal'), ('c', 'se-land', 'xlarge'), ('c', 's24-land-bars', 'large'), ('c', 'i15@200', 'xlarge'),
         ('c', 'i15-land@200', 'normal'), ('c', 'tablet', 'xlarge'), ('w', 'se', 'xlarge'), ('w', 'i15-land', 'xlarge'), ('w', 'reflow', 'normal')]


def conditions(quick, engines, responses):
    out = []

    def add(e, vp, text, **mod):
        if e in engines:
            out.append({**dict(engine=e, vp=vp, text=text, theme='light', contrast='off', forced=False, spacing=False, rootfs=1, textonly=1, real=False), **mod})

    if quick:
        for e, vp, text in QUICK:
            add(e, vp, text)
        add('c', 'reflow', 'xlarge', spacing=True); add('c', 's24', 'xlarge', contrast='on'); add('c', 's24', 'normal', rootfs=2); add('c', 'i15', 'normal', textonly=2)
        add('c', 'i15-land@200', 'xlarge', rootfs=1.3); add('c', 'fold-old', 'xlarge'); add('c', 'reflow', 'large')
    else:
        for vp in VP:                                   # A: 모든 창 × 글자 보통·아주 크게 (Chromium)
            if vp != 'low144':
                add('c', vp, 'normal'); add('c', vp, 'xlarge')
        for vp in TIGHT:                                # A': 접는 단계가 바뀌는 좁고 낮은 창은 '크게'도
            add('c', vp, 'large')
        for vp in RISK:                                 # B: 설정 하나씩, 위험한 창에서만
            add('c', vp, 'xlarge', contrast='on')
            add('c', vp, 'normal', spacing=True); add('c', vp, 'xlarge', spacing=True)
        for vp in ['reflow', 's24-land']:
            add('c', vp, 'xlarge', theme='dark', contrast='on')
        add('c', 'i15', 'normal', theme='dark')
        for vp in ['reflow', 's24', 's24-land']:
            add('c', vp, 'xlarge', forced=True)
        for vp in ['reflow', 's24', 'se-land', 'i15']:
            add('c', vp, 'normal', rootfs=1.3); add('c', vp, 'xlarge', rootfs=1.3); add('c', vp, 'normal', rootfs=2)
        for vp in ['s24', 'i15', 'se-land', 's24-land-bars']:
            add('c', vp, 'xlarge', rootfs=2)
        add('c', 'i15-land@200', 'xlarge', rootfs=1.3); add('c', 'low144', 'xlarge', rootfs=2)
        for vp in ['se', 'i15', 's24', 'se-land', 'reflow']:  # 글자만 키움: 아이폰 Safari 의 aA 글자 확대, 삼성 인터넷·웹뷰의 글자 크기
            add('c', vp, 'normal', textonly=1.5); add('c', vp, 'normal', textonly=2); add('c', vp, 'xlarge', textonly=1.5)
        add('c', 'i15', 'normal', textonly=3); add('c', 'i15', 'xlarge', textonly=2)
        for vp in WK:                                   # C: WebKit 은 위험한 창만
            add('w', vp, 'normal'); add('w', vp, 'xlarge')
        for vp in ['reflow', 'se', 'se-land']:
            add('w', vp, 'xlarge', spacing=True)
        for vp in ['se', 'i15-land']:
            add('w', vp, 'xlarge', contrast='on')
    if responses:                                       # R: 실제 AI 응답 저장본은 결과 화면만
        for e, vp, text in [('c', 'reflow', 'xlarge'), ('c', 's24', 'xlarge'), ('c', 'i15', 'normal'), ('c', 's24-land', 'xlarge'), ('c', 'i15@200', 'large'), ('w', 'se', 'xlarge')]:
            add(e, vp, text, real=True)
    for i, c in enumerate(out):
        c['i'] = i
        c['name'] = label(c)
    return out


def label(c):
    w, h = VP[c['vp']]
    mods = [c['text']] + (['dark'] if c['theme'] == 'dark' else []) + (['contrast'] if c['contrast'] == 'on' else []) + (['forced'] if c['forced'] else []) \
        + (['spacing'] if c['spacing'] else []) + ([f"rootfs{c['rootfs']}"] if c['rootfs'] != 1 else []) + ([f"textonly{c['textonly']}"] if c['textonly'] != 1 else []) + (['real'] if c['real'] else [])
    return f"{c['engine']}_{c['vp']}_{w}x{h}_" + '+'.join(mods)


# ---------------------------------------------------------------- 페이지 안에서 도는 검사 ----
INIT = r"""
(() => {
  if (!sessionStorage.__lc) { Object.assign(localStorage, __STORE__); sessionStorage.__lc = 1; }
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: { getVoices: () => [], cancel() {}, speak() {}, speaking: false } });
  try { Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: () => Promise.reject(new Error('no clipboard')) } }); } catch {}
  // 가짜 카메라: 빈 영상. 화면 배치만 보면 되므로 안내 글은 검사기가 바꿔 넣는다
  const dev = { getUserMedia: async () => { if (window.__camDeny) throw new DOMException('denied', 'NotAllowedError'); return { getVideoTracks: () => [], getTracks: () => [] }; } };
  Object.defineProperty(Navigator.prototype, 'mediaDevices', { configurable: true, get: () => dev }); // WebKit 은 원래 객체에 덮어쓴 것을 무시한다
  Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', { configurable: true, get() { return null; }, set() {} });
  HTMLMediaElement.prototype.play = () => Promise.resolve();
})();
"""

SETTLE = '() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())))'

CHECK = r"""
(arg) => {
  const D = document, root = D.documentElement;
  window.scrollTo(0, 0);
  const VW = root.clientWidth, VH = window.innerHeight;
  const cs = (e) => getComputedStyle(e);
  const SKIP = '[hidden], .sprite, [inert], script, style, noscript, template, #__lc';
  const folded = (e) => { const d = e.closest('details:not([open])'); return !!d && !e.closest('summary'); }; // 접힌 details 의 내용은 그려지지 않는다
  const shown = (e) => !e.closest(SKIP) && !folded(e) && e.getClientRects().length > 0 && cs(e).visibility !== 'hidden';
  const srOnly = (e) => { const c = e.closest('.sr-only, .skip'); return !!c && !c.matches(':focus, :focus-within'); };
  const path = (e) => {
    const seg = [];
    for (let n = e; n && n !== D.body && n.nodeType === 1; n = n.parentElement) {
      if (n.id) { seg.unshift('#' + n.id); break; }
      let s = n.tagName.toLowerCase();
      const cls = [...n.classList].filter((c) => !/^(is-stuck|sr-only|urgent)$/.test(c)).slice(0, 2).join('.');
      if (cls) s += '.' + cls;
      const sib = n.parentElement ? [...n.parentElement.children].filter((c) => c.tagName === n.tagName) : [];
      if (sib.length > 1) s += ':nth-of-type(' + (sib.indexOf(n) + 1) + ')';
      seg.unshift(s);
    }
    return seg.join(' > ') || 'body';
  };
  const words = (e) => (e.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 28);
  const layers = new Map();
  const layerOf = (e) => {
    if (layers.has(e)) return layers.get(e);
    let v = 'flow';
    for (let n = e; n && n !== root; n = n.parentElement) { const p = cs(n).position; if (p === 'fixed' || p === 'sticky') { v = p; break; } }
    layers.set(e, v); return v;
  };
  const found = new Map();
  const add = (t, sub, e, rect, d) => {
    const sel = path(e), k = t + '|' + sub + '|' + sel;
    if (found.has(k)) { found.get(k).n++; return; }
    const fixed = layerOf(e) !== 'flow';
    found.set(k, { t, sub, sel, txt: words(e), fixed, n: 1, d: d || '', sev: t === 'F' || /^(scroll-box|focus-ring|image-crop)/.test(sub) ? 'warn' : 'fail',
      rect: [Math.round(rect.left), Math.round(rect.top), Math.round(rect.width), Math.round(rect.height)] });
  };
  const r1 = (v) => Math.round(v * 10) / 10;

  // ---- 모으기: 보이는 요소, 글자 줄, 누를 수 있는 것
  const els = [...D.body.querySelectorAll('*')].filter((e) => !(e instanceof SVGElement) && shown(e) && !srOnly(e));
  const texts = [];
  const tw = D.createTreeWalker(D.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = tw.nextNode());) {
    if (!n.nodeValue.trim()) continue;
    const p = n.parentElement;
    if (!p || p instanceof SVGElement || !shown(p) || srOnly(p)) continue;
    const g = D.createRange(); g.selectNodeContents(n);
    const rects = [...g.getClientRects()].filter((b) => b.width > 0.5 && b.height > 0.5);
    if (rects.length) texts.push({ n, p, rects });
  }
  const ctrls = els.filter((e) => e.matches('a[href], button, input, select, textarea, summary, [tabindex="0"]') && e.type !== 'hidden');
  const labelOf = (e) => e.closest('label');
  const boxedMemo = new Map(), edged = new Set();
  const boxed = (a) => {
    if (boxedMemo.has(a)) return boxedMemo.get(a);
    const s = cs(a);
    const edge = ['Top', 'Right', 'Bottom', 'Left'].some((k) => parseFloat(s['border' + k + 'Width']) > 0 && s['border' + k + 'Style'] !== 'none');
    const fill = s.backgroundColor && !/rgba\(\s*0,\s*0,\s*0,\s*0\s*\)|transparent/.test(s.backgroundColor);
    const v = a !== D.body && a !== root && (edge || fill || a.matches('button, a.btn, summary'));
    boxedMemo.set(a, v); if (v && edge) edged.add(a); return v;
  };
  const boxAbove = (e) => { for (let a = e.parentElement; a && a !== D.body; a = a.parentElement) if (boxed(a)) return a; return null; };

  // ---- 1 잘림: 넘침을 감춘 조상에 잘린 글자·버튼, 창 밖으로 나간 고정 요소, 제 상자 밖으로 삐져나온 글자
  const clipBy = (e, r) => {
    let sx = false, sy = false;
    for (let a = e.parentElement; a && a !== root; a = a.parentElement) {
      const s = cs(a), ox = s.overflowX, oy = s.overflowY;
      if (ox !== 'visible' || oy !== 'visible') {
        const b = a.getBoundingClientRect(), L = b.left + a.clientLeft, Tp = b.top + a.clientTop, R = L + a.clientWidth, B = Tp + a.clientHeight;
        if (/auto|scroll/.test(ox)) sx = true; else if (!sx && /hidden|clip/.test(ox) && (r.left < L - 1 || r.right > R + 1)) return { a, axis: 'x', over: Math.max(L - r.left, r.right - R) };
        if (/auto|scroll/.test(oy)) sy = true; else if (!sy && /hidden|clip/.test(oy) && (r.top < Tp - 1 || r.bottom > B + 1)) return { a, axis: 'y', over: Math.max(Tp - r.top, r.bottom - B) };
      }
      if (s.position === 'fixed') { // 창이 곧 테두리: 안에서 스크롤할 수 없는 방향으로 창을 벗어났는가
        if (!sx && (r.left < -1 || r.right > VW + 1)) return { a, axis: 'x', over: Math.max(-r.left, r.right - VW), win: true };
        if (!sy && (r.top < -1 || r.bottom > VH + 1)) return { a, axis: 'y', over: Math.max(-r.top, r.bottom - VH), win: true };
        return null;
      }
    }
    if (r.left < -1) return { a: D.body, axis: 'x', over: -r.left, win: true }; // 왼쪽 밖은 스크롤로도 못 간다
    return null;
  };
  const painted = (e, r) => {
    let L = r.left, Tp = r.top, R = r.right, B = r.bottom;
    for (let a = e.parentElement; a && a !== root; a = a.parentElement) {
      const s = cs(a);
      if (s.overflowX !== 'visible' || s.overflowY !== 'visible') { const b = a.getBoundingClientRect(); L = Math.max(L, b.left + a.clientLeft); Tp = Math.max(Tp, b.top + a.clientTop); R = Math.min(R, b.left + a.clientLeft + a.clientWidth); B = Math.min(B, b.top + a.clientTop + a.clientHeight); }
      if (s.position === 'fixed') { L = Math.max(L, 0); Tp = Math.max(Tp, 0); R = Math.min(R, VW); B = Math.min(B, VH); break; }
    }
    return R - L > 1 && B - Tp > 1 ? { left: L, top: Tp, right: R, bottom: B, width: R - L, height: B - Tp } : null;
  };
  const cut = (e, r) => { const c = clipBy(e, r); if (c) add(1, c.win ? 'window-cut-' + c.axis : 'clip-' + c.axis, e, r, r1(c.over) + 'px, ' + path(c.a)); return !!c; };
  for (const t of texts) {
    for (const r of t.rects) {
      if (cut(t.p, r)) break;
      const box = boxed(t.p) ? t.p : boxAbove(t.p);
      if (!box) continue;
      const b = box.getBoundingClientRect(), tolY = Math.max(2, r.height * 0.15);
      const ox = Math.max(b.left - r.left, r.right - b.right), oy = Math.max(b.top - r.top, r.bottom - b.bottom);
      if (ox > 1.5 || oy > tolY) { add(1, 'spill-' + (ox > 1.5 ? 'x' : 'y'), t.p, r, r1(Math.max(ox, oy)) + 'px 밖, 상자 ' + path(box)); break; }
    }
  }
  for (const e of ctrls) cut(e, e.getBoundingClientRect());
  for (const e of D.body.querySelectorAll('img, svg.ico, video')) {
    if (!shown(e) || srOnly(e)) continue;
    const r = e.getBoundingClientRect(); if (r.width < 1 || r.height < 1) continue;
    cut(e, r);
    if (e.tagName === 'IMG' && cs(e).objectFit === 'cover' && e.naturalWidth && Math.abs(e.naturalWidth / e.naturalHeight / (r.width / r.height) - 1) > 0.02) add(1, 'image-crop', e, r, '사진의 일부만 보임(object-fit: cover)');
  }
  for (const e of els) {
    const s = cs(e), ox = s.overflowX, oy = s.overflowY, r = e.getBoundingClientRect();
    if (e.clientWidth > 0 && /hidden|clip/.test(ox) && e.scrollWidth > e.clientWidth + 1) add(1, 'own-x', e, r, (e.scrollWidth - e.clientWidth) + 'px 감춤');
    if (e.clientHeight > 0 && /hidden|clip/.test(oy) && e.scrollHeight > e.clientHeight + 1) add(1, 'own-y', e, r, (e.scrollHeight - e.clientHeight) + 'px 감춤');
    if (s.textOverflow === 'ellipsis' && e.scrollWidth > e.clientWidth) add(1, 'ellipsis', e, r, '말줄임');
    if (s.webkitLineClamp && s.webkitLineClamp !== 'none') add(1, 'line-clamp', e, r, '줄 수 제한 ' + s.webkitLineClamp);
    if (e.clientWidth > 0 && /auto|scroll/.test(ox) && e.scrollWidth > e.clientWidth + 1) add(2, 'inner-x', e, r, (e.scrollWidth - e.clientWidth) + 'px 가로 스크롤');
    if (e.clientHeight > 0 && /auto|scroll/.test(oy) && e.scrollHeight > e.clientHeight + 1) {
      const top = r.top + e.clientTop, bottom = top + e.clientHeight, out = (q) => q.top < top - 1 || q.bottom > bottom + 1;
      const hid = texts.find((t) => e.contains(t.p) && t.rects.some(out)) || ctrls.map((c) => ({ p: c, r: c.getBoundingClientRect() })).find((c) => e.contains(c.p) && out(c.r));
      if (hid) add(1, 'scroll-box-y', e, r, '안쪽 스크롤 상자에 잘려 보임: "' + words(hid.p) + '" (' + (e.scrollHeight - e.clientHeight) + 'px 가 상자 밖, 상자 안을 밀어야 나옴)');
    }
    if (boxed(e)) { const up = boxAbove(e); if (up && edged.has(up) && layerOf(e) === layerOf(up)) { const b = up.getBoundingClientRect(), o = Math.max(b.left - r.left, r.right - b.right); if (o > 1.5) add(1, 'box-spill-x', e, r, r1(o) + 'px 밖, 상자 ' + path(up)); } }
  }

  // ---- 2 가로 넘침
  const sw = Math.max(root.scrollWidth, D.body.scrollWidth);
  if (sw > VW + 1) {
    const wide = els.filter((e) => layerOf(e) === 'flow' && e.getBoundingClientRect().right > VW + 1);
    const deep = wide.filter((e) => !wide.some((o) => o !== e && e.contains(o)));
    const worst = deep.sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right)[0] || D.body;
    add(2, 'page-x', worst, worst.getBoundingClientRect(), '문서 폭 ' + sw + ' > 창 ' + VW + ' (' + deep.slice(0, 3).map(path).join(', ') + ')');
  }

  // ---- 4 겹침, 작은 누름 영역
  const hit = (a, b, m) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > m && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > Math.max(m, 0.08 * Math.min(a.height, b.height));
  const cr = ctrls.map((e) => ({ e, r: painted(e, e.getBoundingClientRect()) })).filter((c) => c.r);
  for (const { e, r } of cr) {
    const lab = e.matches('input') && labelOf(e), u = lab ? lab.getBoundingClientRect() : r;
    const w = Math.max(r.width, lab ? u.width : 0), h = Math.max(r.height, lab ? u.height : 0);
    if (w < 23.5 || h < 23.5) add(4, 'target-24', e, r, r1(w) + '×' + r1(h));
  }
  for (let i = 0; i < cr.length; i++) for (let j = i + 1; j < cr.length; j++) {
    const a = cr[i], b = cr[j];
    if (a.e.contains(b.e) || b.e.contains(a.e) || layerOf(a.e) !== layerOf(b.e)) continue;
    if (hit(a.r, b.r, 2)) add(4, 'controls', a.e, a.r, '겹친 것 ' + path(b.e));
  }
  const tr = [];
  texts.forEach((t, i) => t.rects.forEach((r) => { const v = painted(t.p, r); if (v) tr.push({ i, p: t.p, r: v }); }));
  tr.sort((a, b) => a.r.top - b.r.top);
  for (let i = 0; i < tr.length; i++) for (let j = i + 1; j < tr.length && tr[j].r.top < tr[i].r.bottom - 3; j++) {
    const a = tr[i], b = tr[j];
    if (a.i === b.i || layerOf(a.p) !== layerOf(b.p)) continue;
    if (hit(a.r, b.r, 3)) add(4, 'text', a.p, a.r, '겹친 글 ' + path(b.p) + ' "' + words(b.p) + '"');
  }
  for (const t of tr) for (const c of cr) {
    if (c.e.contains(t.p) || layerOf(c.e) !== layerOf(t.p)) continue;
    const lab = labelOf(c.e); if (lab && lab.contains(t.p)) continue;
    if (hit(t.r, c.r, 3)) add(4, 'text-control', t.p, t.r, '버튼 ' + path(c.e) + ' 과 겹침');
  }

  // ---- 3·5 가려짐·닿을 수 없음: 페이지를 끝까지 내려 보며, 각 글자 줄과 버튼의 점이 한 번이라도 창 안에서 맨 위에 드러나는가
  const clear = (own, t) => !!t && (own.contains(t) || t.contains(own) || (labelOf(own) && labelOf(own) === labelOf(t)));
  const pts = [];
  for (const t of texts) { const b = t.p.getBoundingClientRect(); for (const r of t.rects) pts.push({ own: t.p, kind: 'text', dx: r.left + r.width / 2 - b.left, dy: r.top + r.height / 2 - b.top, r }); }
  const P5 = [[0.5, 0.5], [0.12, 0.12], [0.88, 0.12], [0.12, 0.88], [0.88, 0.88]];
  for (const { e, r } of cr) { const b = e.getBoundingClientRect(); for (const [fx, fy] of P5) pts.push({ own: e, kind: 'ctrl', dx: r.left - b.left + r.width * fx, dy: r.top - b.top + r.height * fy, r }); }
  const probe = (p) => {
    const b = p.own.getBoundingClientRect(), x = b.left + p.dx, y = b.top + p.dy;
    if (x < 0 || x >= VW || y < 0 || y >= VH) return;
    p.inView = true;
    const t = D.elementFromPoint(x, y);
    if (clear(p.own, t)) p.ok = true; else p.by = t;
  };
  const maxY = Math.max(0, root.scrollHeight - VH), step = Math.max(24, Math.floor(VH / 4), Math.ceil(maxY / 300));
  for (let y = 0; ; y = Math.min(maxY, y + step)) {
    window.scrollTo(0, y);
    for (const p of pts) if (!p.ok) probe(p);
    if (y >= maxY) break;
  }
  const moved = new Map();
  for (const p of pts) if (!p.ok) { // 안쪽 스크롤 상자·가로 스크롤까지 써 본다
    p.own.scrollIntoView({ block: 'center', inline: 'center' });
    for (let a = p.own.parentElement; a && a !== root; a = a.parentElement) {
      if (!/auto|scroll/.test(cs(a).overflowY) || a.scrollHeight <= a.clientHeight) continue;
      if (!moved.has(a)) moved.set(a, a.scrollTop);
      const b = a.getBoundingClientRect(), o = p.own.getBoundingClientRect();
      a.scrollTop += o.top + p.dy - (b.top + a.clientTop + a.clientHeight / 2);
    }
    probe(p);
  }
  moved.forEach((top, a) => { a.scrollTop = top; });
  window.scrollTo(0, 0);
  for (const p of pts) {
    if (p.ok) continue;
    if (!p.inView) { add(5, 'unreachable', p.own, p.r, (p.kind === 'ctrl' ? '버튼의 일부가' : '글자 줄이') + ' 어떤 스크롤로도 창 안에 오지 않음'); continue; }
    let cover = p.by; for (let n = p.by; n && n !== root; n = n.parentElement) { const q = cs(n).position; if (q === 'fixed' || q === 'sticky') { cover = n; break; } }
    const pinned = p.by && /fixed|sticky/.test(cs(cover).position);
    add(pinned ? 3 : 4, pinned ? 'covered' : 'covered-by-content', p.own, p.r, '덮은 것 ' + (p.by ? path(cover) : '?'));
  }

  // ---- 3 초점이 간 버튼이 가려지는가 (키보드·스위치 사용자, WCAG 2.4.11)
  const before = D.activeElement;
  const focusable = cr.map((c) => c.e).concat([...D.querySelectorAll('a.skip, .brand-link')].filter((e) => !e.closest('[inert], [hidden]')));
  for (const e of new Set(focusable)) {
    if (e.disabled) continue;
    try { e.focus({ preventScroll: true }); } catch { continue; }
    if (D.activeElement !== e) continue;
    e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); // 탭으로 옮겨 갈 때 브라우저가 하는 스크롤(scroll-padding 을 따른다). focus() 의 스크롤은 엔진마다 달라 쓰지 않는다
    const full = e.getBoundingClientRect(), b = painted(e, full) || full; // 안쪽 스크롤 상자에 잘린 부분은 scroll-box 로 따로 적는다
    if (e.matches('a.skip, .brand-link')) cut(e, full); // 초점이 가야만 보이는 것: 이때 잘림을 잰다
    for (const [fx, fy] of P5) {
      const x = b.left + b.width * fx, y = b.top + b.height * fy;
      if (x < 0 || x >= VW || y < 0 || y >= VH) { if (fx === 0.5) add(3, 'focus-out', e, b, '초점이 갔는데 가운데가 창 밖'); continue; }
      const t = D.elementFromPoint(x, y);
      if (!clear(e, t)) { add(3, 'focus-covered', e, b, '초점이 갔는데 ' + path(t) + ' 에 가림'); break; }
    }
    // 초점 테두리(바깥으로 그려지는 것)가 창이나 넘침을 감춘 조상에 잘리는가
    const ringOn = e.matches('input') && e.nextElementSibling && cs(e.nextElementSibling).outlineStyle !== 'none' ? e.nextElementSibling : e, rs = cs(ringOn);
    const grow = rs.outlineStyle === 'none' ? 0 : (parseFloat(rs.outlineWidth) || 0) + (parseFloat(rs.outlineOffset) || 0);
    if (grow > 0) {
      const q = ringOn.getBoundingClientRect(), ring = { left: q.left - grow, top: q.top - grow, right: q.right + grow, bottom: q.bottom + grow };
      const pinned = layerOf(ringOn) === 'fixed';
      let lost = Math.max(-ring.left, ring.right - VW, pinned ? -ring.top : 0, pinned ? ring.bottom - VH : 0), by = '창';
      for (let a = ringOn.parentElement; a && a !== root; a = a.parentElement) {
        const s = cs(a); if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
        const c = a.getBoundingClientRect(), L = c.left + a.clientLeft, Tp = c.top + a.clientTop;
        const o = Math.max(L - ring.left, ring.right - (L + a.clientWidth), Tp - ring.top, ring.bottom - (Tp + a.clientHeight));
        if (o > lost) { lost = o; by = path(a); }
      }
      if (lost > 1) add(1, 'focus-ring', e, b, '초점 테두리 ' + r1(Math.min(lost, grow)) + 'px 잘림(' + by + ')');
    }
  }
  if (before && before !== D.body && before.focus) before.focus({ preventScroll: true }); else if (D.activeElement && D.activeElement.blur) D.activeElement.blur();
  window.scrollTo(0, 0);

  // ---- F 첫 화면(참고): 이 화면의 주된 것이 스크롤 없이 보이는가
  const bar = [...D.querySelectorAll('.is-stuck')].find((b) => b.getClientRects().length); // 아래에 붙어 있는 막대(듣기 막대, 동의 화면의 답 막대)
  const limit = bar && bar.getClientRects().length && !bar.closest('[inert]') ? bar.getBoundingClientRect().top : VH;
  for (const sel of arg.keys || []) {
    const k = [...D.querySelectorAll(sel)].find((e) => shown(e) && !srOnly(e));
    if (k) { const r = k.getBoundingClientRect(), end = bar && bar.contains(k) ? VH : limit; if (r.bottom > end + 0.5 || r.top < 0) add('F', 'first-screen', k, r, '아래 끝 ' + r1(r.bottom) + ' > ' + r1(end)); }
  }
  return { findings: [...found.values()], meta: { fold: root.className, vw: VW, vh: VH, docH: root.scrollHeight, stuck: !!bar, texts: texts.length, ctrls: ctrls.length } };
}
"""

MARK = r"""
(m) => {
  if (m.focus) { // 초점이 가야 보이는 문제: 그 요소에 초점을 주고 그 자리를 다시 잰다
    const e = document.querySelector(m.sel);
    if (e) { e.focus({ preventScroll: true }); e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); m = { x: r.left - 7, y: r.top - 7, w: r.width + 14, h: r.height + 14, fixed: true }; }
  }
  const lay = document.createElement('div'); lay.id = '__lc'; document.body.appendChild(lay);
  const b = document.createElement('div'), s = b.style;
  s.position = m.fixed ? 'fixed' : 'absolute'; s.left = m.x + 'px'; s.top = m.y + 'px'; s.width = Math.max(m.w, 8) + 'px'; s.height = Math.max(m.h, 8) + 'px';
  s.outline = '3px solid #ff0a78'; s.outlineOffset = '2px'; s.background = 'rgba(255, 10, 120, 0.16)'; s.zIndex = '99999'; s.pointerEvents = 'none'; s.boxSizing = 'border-box';
  lay.appendChild(b);
  if (!m.fixed) window.scrollTo(Math.max(0, m.x + m.w - innerWidth + 8), Math.max(0, m.y - Math.max(40, (innerHeight - m.h) / 2)));
}
"""
UNMARK = "() => { const l = document.getElementById('__lc'); if (l) l.remove(); if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur(); window.scrollTo(0, 0); }"
SPACING = r"""
() => { const sheet = document.styleSheets[0];
  sheet.insertRule('* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }', sheet.cssRules.length);
  sheet.insertRule('p { margin-bottom: 2em !important; }', sheet.cssRules.length); dispatchEvent(new Event('resize')); }
"""
TEXTONLY = "(k) => { const sheet = document.styleSheets[0]; sheet.insertRule('html { -webkit-text-size-adjust: ' + k * 100 + '% !important; text-size-adjust: ' + k * 100 + '% !important; }', sheet.cssRules.length); dispatchEvent(new Event('resize')); }"
ROOTFS = "(pct) => { document.documentElement.style.fontSize = pct + '%'; dispatchEvent(new Event('resize')); }"
STEP = {'normal': 1, 'large': 1.25, 'xlarge': 1.5}


# ---------------------------------------------------------------- 실행기 ----
def static_notes(public):
    """브라우저 흉내로는 볼 수 없는 것을 코드에서 찾아 적는다(판정에 넣지 않는다)."""
    css, html = (public / 'style.css').read_text(), (public / 'index.html').read_text()
    notes = []
    for n, line in enumerate(css.splitlines(), 1):
        if re.search(r'(?<![\w-])\d+(\.\d+)?vh\b', line):
            notes.append(f'style.css:{n} vh 단위: iOS Safari 는 주소창이 접힌 높이로 계산한다. dvh 나 % 를 쓴다')
        if re.search(r'position:\s*(fixed|sticky)', line) and 'safe-area' not in line and re.search(r'bottom:\s*0|inset:\s*0', line):
            notes.append(f'style.css:{n} 아래에 붙는 고정 요소: 홈 표시줄 자리(safe-area-inset-bottom)를 이 요소나 그 안에서 비우는지 실기기로 확인')
        if re.search(r'text-overflow:\s*ellipsis|line-clamp', line):
            notes.append(f'style.css:{n} 말줄임·줄 수 제한')
    cover = 'viewport-fit=cover' in html
    if 'safe-area-inset' in css and not cover:
        notes.append('index.html viewport 에 viewport-fit=cover 가 없다: env(safe-area-inset-*) 는 0 일 수 있다(브라우저가 스스로 안전 영역 안에 그린다). 실기기 확인')
    if cover and not re.search(r'safe-area-inset-(left|right)', css):
        notes.append('viewport-fit=cover 인데 좌우 safe-area 를 쓰지 않는다: 가로에서 노치에 가려질 수 있다')
    return notes


def serve(public, headers):
    class Local(SimpleHTTPRequestHandler):
        def __init__(self, *a, **kw):
            super().__init__(*a, directory=str(public), **kw)

        def end_headers(self):
            for h in headers:
                self.send_header(h['key'], h['value'])
            self.send_header('Cache-Control', 'no-store')
            super().end_headers()

        def do_POST(self):
            self.send_error(405)  # 판독 요청이 여기까지 오면 안 된다

        def log_message(self, *a):
            pass

    server = ThreadingHTTPServer(('127.0.0.1', 0), Local)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


class Walk:
    """조건 하나: 창을 하나 열어 모든 화면을 차례로 지나가며 잰다."""

    def __init__(self, browser, base, cond, shots, seen_keys):
        self.base, self.cond, self.shots, self.seen = base, cond, shots, seen_keys
        w, h = VP[cond['vp']]
        opts = dict(viewport={'width': w, 'height': h}, device_scale_factor=2, is_mobile=True, has_touch=True, locale='ko-KR', timezone_id='Asia/Seoul',
                    service_workers='block', reduced_motion='reduce')
        if cond['forced']:
            opts['forced_colors'] = 'active'
        self.c = browser.new_context(**opts)
        self.p = self.c.new_page(); self.p.set_default_timeout(8000)
        self.errors, self.out, self.held, self.answer, self.hold = [], [], [], (200, OK), False
        self.c.route('**/*', self.gate); self.p.route('**/api/analyze', self.analyze)
        self.p.on('pageerror', lambda e: self.errors.append(str(e)[:200]))
        store = {'onsori.send': 'agreed', 'onsori.text': cond['text'], 'onsori.theme': cond['theme'], 'onsori.contrast': cond['contrast'], 'onsori.autoread': 'off', 'onsori.camtip': 'said'}
        self.p.add_init_script(INIT.replace('__STORE__', json.dumps(store)))
        self.p.clock.set_fixed_time(T + 'T03:00:00Z')
        self.p.goto(base + '/')
        self.until("() => !document.getElementById('shoot').disabled", '첫 화면')
        self.mods()

    def mods(self):
        """이 조건의 브라우저 글꼴·간격 설정을 지금 연 페이지에 건다(페이지를 새로 열 때마다)."""
        cond = self.cond
        if cond['rootfs'] != 1:
            self.js(ROOTFS, 100 * cond['rootfs'] * STEP[cond['text']])
        if cond['spacing']:
            self.js(SPACING)
        if cond['textonly'] != 1:
            self.js(TEXTONLY, cond['textonly'])
        self.settle()

    def gate(self, route):
        url = route.request.url
        if route.request.method == 'GET' and url.startswith((self.base + '/', 'blob:', 'data:')):
            return route.continue_()
        route.abort()

    def analyze(self, route):
        if self.hold:
            self.held.append(route); return
        route.fulfill(status=self.answer[0], json=self.answer[1])

    def js(self, code, arg=None):
        return self.p.evaluate(code, arg)

    def settle(self, ms=40):
        self.js(SETTLE); self.p.wait_for_timeout(ms); self.js(SETTLE)

    def until(self, cond, what, tries=500, arg=None):
        for _ in range(tries):  # 문자열 조건은 CSP(script-src 'self')가 막아 wait_for_function 을 못 쓴다
            if self.js(cond, arg):
                return
            self.p.wait_for_timeout(15)
        raise RuntimeError(f'기다리던 화면이 오지 않음: {what}')

    def size(self, w, h):
        self.p.set_viewport_size({'width': w, 'height': h})
        try:
            self.until('([w, h]) => innerWidth === w && innerHeight === h', '창 크기', 60, [w, h])
        except RuntimeError:
            pass  # 내용이 창보다 넓으면 휴대폰 흉내가 화면을 줄여 보여 줘서 값이 다르다: 그대로 잰다
        self.settle()

    def click(self, sel):
        self.p.eval_on_selector(sel, 'e => e.click()')

    def check(self, state):
        self.settle()
        res = self.js(CHECK, {'keys': FIRST.get(state.split(':')[0], [])})
        for f in res['findings']:
            f.update(state=state, cond=self.cond['name'], i=self.cond['i'], fold=res['meta']['fold'])
            key = '|'.join([state.split(':')[0], str(f['t']), f['sub'], f['sel']])  # 조건마다 그 문제를 처음 본 화면 상태에서 한 장
            if self.shots and key not in self.seen:
                self.seen.add(key)
                name = re.sub(r'[^0-9A-Za-z가-힣@+._-]+', '-', f"{self.cond['name']}__{state}__{f['t']}{f['sub']}") + '_' + hashlib.md5(f['sel'].encode()).hexdigest()[:6] + '.png'
                x, y, w, h = f['rect']
                self.js(MARK, {'x': x, 'y': y, 'w': w, 'h': h, 'fixed': f['fixed'], 'sel': f['sel'], 'focus': f['sub'].startswith('focus-') or f['sel'].startswith(('a.skip', 'header.top'))})
                self.p.screenshot(path=str(self.shots / name), animations='disabled', caret='hide')
                self.js(UNMARK)
                f['shot'] = name
            self.out.append(f)

    def open(self, d):
        self.answer = (200, d)
        self.p.clock.set_fixed_time(d.get('today', T) + 'T03:00:00Z')
        self.click('.samples li:nth-child(2) button')
        self.until("() => !document.getElementById('result').hidden", '결과 ' + str(d.get('summary'))[:20], 1200)

    def home(self):
        self.click('#b-clear'); self.until("() => !document.getElementById('home').hidden", '첫 화면으로'); self.settle()

    def run(self, real):
        cam = "() => !document.getElementById('camera').hidden"
        if not self.cond['real']:
            self.check('home')
            self.js('(m) => confirmMsg(m)', STATUS_LINE); self.check('home:status')
            self.click('#b-settings'); self.until("() => !document.getElementById('settings').hidden", '설정'); self.check('settings')
            self.js("() => { document.getElementById('prefs-error').hidden = false; }"); self.check('settings:prefs-error')
            self.js("() => { document.getElementById('prefs-error').hidden = true; }")
            self.click('#b-settings-close'); self.until("() => !document.getElementById('home').hidden", '설정 닫기')
            self.js('() => { sendAgreed = false; }'); self.click('#shoot'); self.until("() => !document.getElementById('consent').hidden", '동의'); self.check('consent')
            self.click('#b-consent-no'); self.js('() => { sendAgreed = true; }')
            # 카메라: 처음 안내, 안내 상태마다, 권한 거부
            self.click('#shoot'); self.until(cam, '카메라'); self.check('camera:start')
            for name, hint in HINTS:
                self.js("(h) => { document.getElementById('cam-hint').textContent = onsoriCore.shortHint(h); }", hint); self.check('camera:' + name)
            self.click('#cam-cancel'); self.settle()
            self.js('() => { window.__camDeny = true; }'); self.click('#shoot'); self.until("() => !document.getElementById('cam-denied').hidden", '카메라 거부'); self.check('camera:denied')
            self.click('#cam-cancel'); self.js('() => { window.__camDeny = false; }'); self.settle()
            # 읽는 중, 실패(다시 해 보기 있음·없음)
            self.hold = True; self.click('.samples li:nth-child(2) button')
            self.until("() => !document.getElementById('loading-img').hidden", '읽는 중'); self.check('loading')
            self.hold = False; self.held.pop().fulfill(status=429, json={'error': LONG_ERROR})
            self.until("() => !document.getElementById('loading-error').hidden", '실패'); self.check('loading:error-retry')
            self.click('#b-cancel'); self.settle()
            self.answer = (400, {'error': '사진을 읽을 수 없어요.'}); self.click('.samples li:nth-child(2) button')
            self.until("() => !document.getElementById('loading-error').hidden", '실패 400'); self.check('loading:error')
            self.click('#b-cancel'); self.settle()
        papers = real if self.cond['real'] else FIXTURES
        for name, d in papers.items():
            try:
                self.open(d)
            except RuntimeError as ex:
                self.errors.append(f'{name}: {ex}'); self.p.goto(self.base + '/'); self.until("() => !document.getElementById('shoot').disabled", '다시 열기'); continue
            self.check('result:' + name)
            if name in OPEN_ALL:
                self.click('#b-stop')
                if self.js("() => !document.getElementById('b-copy').hidden"):
                    self.click('#b-copy'); self.until("() => !document.getElementById('inquiry').hidden", '문의 문자 상자')
                self.js("() => { document.querySelector('.how').open = true; }"); self.check(f'result:{name}:open')
            if name == 'ok':
                self.js('() => { sendAgreed = false; }'); self.click('#b-again'); self.until("() => !document.getElementById('consent').hidden", '결과에서 동의'); self.check('consent:from-result')
                self.click('#b-consent-no'); self.js('() => { sendAgreed = true; }'); self.settle()
                self.click('#b-again'); self.until(cam, '결과 위 카메라'); self.check('camera:over-result'); self.click('#cam-cancel'); self.settle()
                w, h = VP[self.cond['vp']]
                if h >= 480:  # 주소창이 나타나 창이 낮아진 순간(페이지를 내린 채). 세로로 든 휴대폰에서만 뜻이 있다
                    self.js('() => window.scrollTo(0, 200)'); self.size(w, h - 90); self.check('result:ok:bar-in')
                self.size(h, w); self.check('result:ok:rotated')  # 결과를 연 채 휴대폰을 돌림
                self.click('#b-again'); self.until(cam, '돌린 채 카메라'); self.size(w, h); self.check('camera:rotated')
                self.click('#cam-cancel'); self.settle()
            self.home()
        if not self.cond['real']:
            # 개인정보 처리 안내는 따로 된 페이지라 위 걸음에 없다: 같은 조건으로 열어 잰다
            self.p.goto(self.base + '/privacy.html'); self.until("() => !!document.querySelector('h1')", '처리 안내'); self.mods(); self.check('privacy')
        self.c.close()
        return self.out, self.errors


def shard(args):
    """프로세스 하나: 브라우저를 띄워 맡은 조건을 차례로 돈다."""
    conds, base_dir, out_dir, shots_on, resp = args
    from playwright.sync_api import sync_playwright
    public = Path(base_dir)
    headers = []
    for cand in (public / 'vercel.json', public.parent / 'vercel.json'):
        if cand.exists():
            headers = json.loads(cand.read_text())['headers'][0]['headers']
    if (public / 'public' / 'index.html').exists():
        public = public / 'public'
    server = serve(public, headers)
    base = f'http://127.0.0.1:{server.server_port}'
    shots = Path(out_dir) / 'shots' if shots_on else None
    real = {}
    for folder in resp:
        for f in sorted(Path(folder).glob('*.json')):
            d = json.loads(f.read_text())
            if isinstance(d, dict) and 'scam' in d:
                real[f.stem[:3]] = d
    findings, problems = [], []
    try:
        with sync_playwright() as pw:
            browsers = {}
            for cond in conds:
                e = cond['engine']
                if e not in browsers:
                    browsers[e] = pw.chromium.launch() if e == 'c' else pw.webkit.launch()
                try:
                    w = Walk(browsers[e], base, cond, shots, set())
                    out, errors = w.run(real)
                    findings += out
                    if errors:
                        problems.append({'cond': cond['name'], 'pageerror': errors[:3]})
                except Exception as ex:  # 한 조건이 멈춰도 나머지는 돈다. 멈춘 조건은 결과에 적는다
                    problems.append({'cond': cond['name'], 'error': str(ex)[:300]})
            for b in browsers.values():
                b.close()
    finally:
        server.shutdown(); server.server_close()
    return findings, problems, [c['name'] for c in conds]


def missing_browsers(engines):
    """띄울 수 없는 브라우저와 그 까닭 한 줄씩(없으면 빈 목록)."""
    try:
        from playwright.sync_api import sync_playwright
    except ImportError as ex:
        return [f'playwright: {ex}']
    out = []
    with sync_playwright() as pw:
        for e in engines:
            kind = pw.chromium if e == 'c' else pw.webkit
            try:
                kind.launch().close()
            except Exception as ex:
                out.append(f'{kind.name}: {str(ex).splitlines()[0][:200]}')
    return out


def main():
    ap = argparse.ArgumentParser(description='온소리 화면 잘림 검출기')
    ap.add_argument('--base', required=True); ap.add_argument('--out', default='layout_out'); ap.add_argument('--quick', action='store_true')
    ap.add_argument('--jobs', type=int, default=8); ap.add_argument('--engine', default='c,w'); ap.add_argument('--only', default='')
    ap.add_argument('--responses', nargs='*', default=[]); ap.add_argument('--no-shots', action='store_true'); ap.add_argument('--allow', default='')
    a = ap.parse_args()
    out = Path(a.out).resolve(); (out / 'shots').mkdir(parents=True, exist_ok=True)
    conds = [c for c in conditions(a.quick, a.engine.split(','), a.responses) if a.only in c['name']]
    # a missing browser (a Python whose Playwright has no WebKit) is said up front, not after the other shards finish
    missing = missing_browsers(sorted({c['engine'] for c in conds}))
    if missing:
        print(f'브라우저를 띄우지 못해 검사하지 않았어요({sys.executable}).'); [print('  ', m) for m in missing]
        print('  Playwright 의 Chromium·WebKit 이 모두 있는 Python 으로 돌리거나 `python3 -m playwright install chromium webkit` 으로 받아 주세요.')
        sys.exit(2)
    jobs = max(1, min(a.jobs, len(conds)))
    parts = [conds[k::jobs] for k in range(jobs)]
    with concurrent.futures.ProcessPoolExecutor(jobs) as ex:
        done = list(ex.map(shard, [(p, str(Path(a.base).resolve()), str(out), not a.no_shots, a.responses) for p in parts]))
    raw = [f for d in done for f in d[0]]
    problems = sorted([p for d in done for p in d[1]], key=lambda p: p['cond'])
    # 글자 간격을 키운 조건에서만 나오는 것은 유형 6 으로 옮긴다(같은 창·글자의 기본 조건에 없던 것)
    plain = {(f['cond'].replace('+spacing', ''), f['state'], f['t'], f['sub'], f['sel']) for f in raw if '+spacing' not in f['cond']}
    for f in raw:
        if '+spacing' in f['cond'] and f['t'] != 'F' and (f['cond'].replace('+spacing', ''), f['state'], f['t'], f['sub'], f['sel']) not in plain:
            f['sub'] = f"{f['t']}-{f['sub']}"; f['t'] = 6
    # 같은 문제(엔진·화면·유형·요소)를 하나로 묶고, 나온 조건을 모두 적는다. 캡처는 번호가 가장 앞선 조건의 것 하나만 남긴다
    groups = {}
    for f in sorted(raw, key=lambda f: (f['i'], f['state'], str(f['t']), f['sub'], f['sel'])):
        screen = f['state'].split(':')[0]
        k = (f['cond'][0], screen, str(f['t']), f['sub'], f['sel'])
        g = groups.setdefault(k, {'engine': f['cond'][0], 'screen': screen, 'type': f['t'], 'sub': f['sub'], 'sel': f['sel'], 'text': f['txt'], 'detail': f['d'], 'rect': f['rect'], 'sev': f['sev'],
                                  'first': f['cond'], 'first_state': f['state'], 'shot': None, 'beyond_only': True, 'conds': {}})
        g['conds'].setdefault(f['cond'], []).append(f['state'])
        if f['cond'].split('_')[1] not in BEYOND:
            g['beyond_only'] = False
        if f.get('shot') and not g['shot']:
            g['shot'] = f['shot']
    keep = {g['shot'] for g in groups.values() if g['shot']}
    for png in (out / 'shots').glob('*.png'):
        if png.name not in keep:
            png.unlink()
    items = sorted(groups.values(), key=lambda g: (str(g['type']), g['screen'], g['sub'], g['sel'], g['engine']))
    for g in items:
        g['n_conds'] = len(g['conds'])
    counts = {}
    for g in items:
        if not g['beyond_only']:
            k = str(g['type']) + ('' if g['sev'] == 'fail' else ' 참고')
            counts[k] = counts.get(k, 0) + 1
    # --allow <전에 만든 findings.json>: 거기 없던 (문제, 조건) 쌍이 하나라도 생기면 실패. 참고 등급(F 첫 화면, 안쪽 스크롤)도 넓어지면 잡는다
    pair = lambda g, c: ' | '.join([g['engine'], g['screen'], str(g['type']), g['sub'], g['sel'], c])
    new = None
    if a.allow:
        allowed = {pair(g, c) for g in json.loads(Path(a.allow).read_text())['findings'] for c in g['conds']}
        new = sorted(pair(g, c) for g in items for c in g['conds'] if c.split('_')[1] not in BEYOND and pair(g, c) not in allowed)
    public = Path(a.base).resolve() / 'public' if (Path(a.base) / 'public' / 'index.html').exists() else Path(a.base).resolve()
    result = {'base': str(Path(a.base).resolve()), 'mode': 'quick' if a.quick else 'full', 'conditions': [c['name'] for c in conds], 'counts': dict(sorted(counts.items())),
              'problems': problems, 'static': static_notes(public), 'new': new, 'findings': items}
    (out / 'findings.json').write_text(json.dumps(result, ensure_ascii=False, indent=1, sort_keys=True))
    fails = sum(v for k, v in counts.items() if '참고' not in k) if new is None else len(new)
    if new is not None:
        print(f'허용 목록({a.allow})에 없는 것 {len(new)}건'); [print('  새로:', n) for n in new[:12]]
    print(f"조건 {len(conds)}개, 고칠 것 {fails}건 (유형별 {dict(sorted(counts.items()))}), 멈춘 조건 {len(problems)}개 → {out / 'findings.json'}")
    for p in problems[:10]:
        print('  멈춤:', json.dumps(p, ensure_ascii=False)[:300])
    sys.exit(1 if fails or problems else 0)


if __name__ == '__main__':
    main()
