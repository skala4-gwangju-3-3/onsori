#!/usr/bin/env python3
"""온소리 핵심 흐름 시험 (flow_check.py)

앱을 실제 브라우저(Chromium)로 열고 사람처럼 버튼을 눌러 아래 세 흐름을 확인한다.
  1 가상 견본을 고르면 결과 화면에 금액·기한·할 일이 나온다
  2 사기 위험·주의 결과에는 금액·기한과 서류의 문의처 전화 버튼이 없고, 신고 안내가 나온다
  3 읽는 중에 취소하면 첫 화면으로 돌아가고, 늦게 온 응답이 화면을 바꾸지 않는다

실행:  npm run test:flow   (= python3 test/flow/flow_check.py, 윈도우에서는 py test/flow/flow_check.py)
끝 코드: 모두 통과하면 0, 하나라도 실패하면 1, 브라우저를 띄우지 못하면 2

필요한 것: Python 3 + playwright(Chromium). 네트워크와 AI는 쓰지 않는다: 판독 요청은 가로채 저장해 둔 가상 응답을
돌려주고, 이 컴퓨터 밖으로 나가려는 요청이 있으면 막고 실패로 친다. 가상 응답과 로컬 서버는 layout_check.py 의 것을 함께 쓴다.
"""
import json, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'test' / 'layout'))
from layout_check import FIXTURES, INIT, T, missing_browsers, serve  # noqa: E402

HOTLINES = ['tel:112', 'tel:1394', 'tel:118']  # index.html 에 적어 둔 신고·상담 전화
# 가상 응답에 든 금액·기한·문의처·보낸 곳과, 숫자가 없는 글(납부 방법, 할 일). 위험·주의일 때는 페이지 어디에도(숨은 글에도) 있으면 안 된다
PAPER_WORDS = ['58,320', '58320', '3월 10일', '2027', 'D-86', '1588', '한빛전력공사', FIXTURES['ok']['how_to'], FIXTURES['ok']['actions'][1]]
# 취소는 요청도 끊는다. 끊기 직전에 이미 도착한 응답까지 시험하려고, 끊으라는 신호를 듣지 않는 fetch 로 바꾼다
DEAF_FETCH = "(() => { const real = window.fetch; window.fetch = (url, opt = {}) => real(url, { ...opt, signal: undefined }); })();"


class App:
    """처음 온 사람의 휴대폰 하나: 저장된 설정도 동의도 없다. answer 가 None 이면 판독 응답을 붙잡아 둔다."""

    def __init__(self, browser, base, answer, init):
        self.base, self.answer = base, answer
        self.sent, self.held, self.problems = [], [], []
        self.context = browser.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True,
                                           locale='ko-KR', timezone_id='Asia/Seoul', service_workers='block', reduced_motion='reduce')
        self.page = self.context.new_page()
        self.page.set_default_timeout(10_000)
        # 시계를 고정하면 setTimeout 안에서 난 오류는 Playwright 가 알려 주지 않는다. 클릭 처리와 Promise 에서 난 오류만 잡힌다
        self.page.on('pageerror', lambda e: self.problems.append(f'페이지 오류: {e}'))
        self.context.route('**/*', self.gate)
        self.page.route('**/api/analyze', self.analyze)
        self.page.add_init_script(INIT.replace('__STORE__', '{}') + init)
        self.page.clock.set_fixed_time(T + 'T03:00:00Z')  # 가상 응답의 '오늘'. 남은 날이 언제 돌려도 같다
        self.page.goto(base + '/')

    def gate(self, route):
        if route.request.url.startswith((self.base + '/', 'blob:', 'data:')):
            return route.continue_()
        self.problems.append(f'밖으로 나가려는 요청: {route.request.url}')
        route.abort()

    def analyze(self, route):
        self.sent.append(route.request.post_data_json)
        if self.answer is None:
            self.held.append(route)
        else:
            route.fulfill(json=self.answer)

    def screen(self, name):
        return self.page.locator('#' + name)

    def pick_sample(self):
        self.page.get_by_role('button', name='전기요금', exact=True).click()

    def cancel(self):
        self.page.get_by_role('button', name='취소', exact=True).click()

    def close(self):
        for route in self.held:  # 답하지 않은 요청을 남기고 닫으면 Playwright 가 오류를 찍는다
            route.abort()
        self.context.close()


# ---------------------------------------------------------------- 흐름 ----
def sample_result(app, expect):
    app.pick_sample()
    expect(app.screen('result')).to_be_visible()
    expect(app.screen('home')).to_be_hidden()
    expect(app.screen('scam')).to_be_hidden()
    expect(app.screen('glance-amount').locator('.keep')).to_have_text('58,320원')
    expect(app.screen('glance-due').locator('.value')).to_have_text('2027년 3월 10일')
    expect(app.screen('glance-due')).to_contain_text('D-86')
    expect(app.screen('actions').locator('li')).to_have_text(FIXTURES['ok']['actions'])
    for part in ('glance-amount', 'glance-due', 'actions'):
        expect(app.screen(part)).to_be_visible()
    call = app.page.get_by_role('link', name='전화하기')  # 흐름 2에서 없어야 할 버튼이 여기서는 있다
    expect(call).to_be_visible()
    expect(call).to_have_attribute('href', 'tel:15880000')
    # 사진 한 장이 JPEG 로 한 번만 나갔다
    assert len(app.sent) == 1, f'판독 요청이 한 번이 아니라 {len(app.sent)}번 나감'
    assert app.sent[0]['media_type'] == 'image/jpeg' and app.sent[0]['image'].startswith('/9j/'), '보낸 사진이 JPEG 가 아님'


def scam_result(title):
    def flow(app, expect):
        app.pick_sample()
        expect(app.screen('result')).to_be_visible()
        expect(app.page.get_by_role('heading', name=title, exact=True)).to_be_visible()
        for part in ('glance', 'b-call', 'preview'):  # 금액·기한 칸, 서류의 문의처 전화 버튼, 금액이 찍힌 사진
            expect(app.screen(part)).to_be_hidden()
        page_text = app.page.locator('body').text_content()
        leaked = [word for word in PAPER_WORDS if word in page_text]
        assert not leaked, f'서류 내용이 페이지에 남음: {leaked}'
        expect(app.page.get_by_role('heading', name='신고·상담 전화')).to_be_visible()
        calls = app.page.locator('a[href^="tel:"]')
        links = calls.evaluate_all('(all) => all.map((a) => a.getAttribute("href"))')
        assert links == HOTLINES, f'전화 링크가 신고·상담 전화 셋이 아님: {links}'
        for i in range(len(HOTLINES)):
            expect(calls.nth(i)).to_be_visible()
    return flow


def start_reading(app, expect):
    app.pick_sample()
    expect(app.screen('loading-img')).to_be_visible()  # 사진이 서버로 나갔을 때 보인다
    expect(app.screen('loading')).to_be_visible()
    for _ in range(200):
        if app.held:
            return
        app.page.wait_for_timeout(25)
    raise AssertionError('판독 요청이 나가지 않음')


def expect_home(app, expect):
    expect(app.screen('home')).to_be_visible()
    for other in ('loading', 'result'):
        expect(app.screen(other)).to_be_hidden()
    expect(app.screen('shoot')).to_be_focused()


def cancel_reading(app, expect):
    start_reading(app, expect)
    with app.page.expect_event('requestfailed', lambda r: r.url.endswith('/api/analyze')):  # 보낸 요청도 끊는다
        app.cancel()
    expect_home(app, expect)


def late_answer(app, expect):
    start_reading(app, expect)
    app.cancel()
    expect_home(app, expect)
    with app.page.expect_event('requestfinished', lambda r: r.url.endswith('/api/analyze')):
        app.held.pop().fulfill(json=FIXTURES['ok'])
    app.page.wait_for_timeout(300)  # 응답이 페이지에 닿은 뒤 화면을 바꿀 틈을 준다
    expect_home(app, expect)
    assert '58,320' not in app.page.locator('body').text_content(), '취소한 서류의 금액이 페이지에 남음'


# 이름, 흐름, 저장해 둔 응답(None 이면 붙잡아 둠), 페이지에 더 넣을 스크립트
# 서버는 위험·주의면 금액·기한을 비워 보낸다. 여기서는 비우지 않은 응답을 줘서 화면이 스스로 막는지 본다
FLOWS = [
    ('1 견본을 고르면 금액·기한·할 일이 나온다', sample_result, FIXTURES['ok'], ''),
    ('2 사기 위험이면 숫자와 전화 버튼 대신 신고 안내가 나온다', scam_result('사기일 수 있어요'), FIXTURES['danger'], ''),
    ('2 사기 주의여도 숫자와 전화 버튼 대신 신고 안내가 나온다', scam_result('주의가 필요해요'), FIXTURES['caution'], ''),
    ('3 읽는 중에 취소하면 요청을 끊고 첫 화면으로 돌아간다', cancel_reading, None, ''),
    ('3 취소한 뒤 늦게 온 응답은 화면을 바꾸지 않는다', late_answer, None, DEAF_FETCH),
]


def main():
    sys.stdout.reconfigure(encoding='utf-8')  # 영어 윈도우에서 출력을 파일이나 CI 로 넘기면 한글을 못 써서 멈춘다
    missing = missing_browsers(['c'])
    if missing:
        print(f'브라우저를 띄우지 못해 시험하지 않았어요({sys.executable}).\n   {missing[0]}')
        py = 'py' if sys.platform == 'win32' else 'python3'
        print(f'  `{py} -m pip install playwright` 와 `{py} -m playwright install chromium` 으로 받아 주세요.')
        return 2
    from playwright.sync_api import expect, sync_playwright
    expect.set_options(timeout=10_000)
    headers = json.loads((ROOT / 'vercel.json').read_text(encoding='utf-8'))['headers'][0]['headers']  # 운영과 같은 보안 헤더
    server = serve(ROOT / 'public', headers)
    failed = 0
    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            for name, flow, answer, init in FLOWS:
                app = App(browser, f'http://127.0.0.1:{server.server_port}', answer, init)
                try:
                    flow(app, expect)
                    assert not app.problems, '; '.join(app.problems)
                    print(f'통과  {name}')
                except Exception as ex:  # 한 흐름이 실패해도 나머지는 돈다
                    failed += 1
                    print(f'실패  {name}\n      ' + str(ex).strip().replace('\n', '\n      '))
                finally:
                    app.close()
            browser.close()
    finally:
        server.shutdown()
        server.server_close()
    print(f'{len(FLOWS) - failed}/{len(FLOWS)} 통과')
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
