// Self-check of the Apple shell on this Mac, run by ../check.sh. It builds the app's own window (makeWindow), drops the
// sample photos on it one by one, then probes the network walls and the file server. PASS/FAIL lines, exit 1 on a FAIL.
// usage: check <web root> <out dir> <sink port> <photo>...   (1-electric.png among the photos)
// Only pass/fail and timings are printed: no text of the papers.
import AppKit
import WebKit

let args = CommandLine.arguments
guard args.count >= 5 else { print("usage: check <web root> <out dir> <sink port> <photo>..."); exit(2) }
let out = URL(fileURLWithPath: args[2], isDirectory: true)
let sink = "http://127.0.0.1:\(args[3])" // a local listener: whatever reaches it has left the web view
let photos = args.dropFirst(4).map { URL(fileURLWithPath: $0) }

NSApplication.shared.setActivationPolicy(.accessory)
let shell = Shell(root: URL(fileURLWithPath: args[1]), store: .nonPersistent()) // leaves no settings behind
let mute = "if ('speechSynthesis' in window) speechSynthesis.speak = () => {};" // silent: what the page would say is dropped
shell.config.userContentController.addUserScript(WKUserScript(source: mute, injectionTime: .atDocumentStart, forMainFrameOnly: true))
let window = makeWindow(shell)
window.orderFrontRegardless() // the page sends a photo only while it is in front
let web = window.contentView as! WKWebView
var failed = 0

@MainActor func js(_ body: String) async -> Any? {
  try? await web.callAsyncJavaScript(body, arguments: ["sink": sink], contentWorld: .page)
}

@MainActor func json(_ body: String) async -> [String: Any] {
  guard let s = await js(body) as? String, let o = try? JSONSerialization.jsonObject(with: Data(s.utf8)) as? [String: Any] else { return [:] }
  return o
}

@MainActor func until(_ condition: String, seconds: Double) async -> Bool {
  let end = Date().addingTimeInterval(seconds)
  while Date() < end {
    if await js("return Boolean(\(condition));") as? Bool == true { return true }
    try? await Task.sleep(for: .milliseconds(300))
  }
  return false
}

@MainActor func report(_ name: String, _ ok: Bool, _ detail: Any) {
  print(ok ? "PASS" : "FAIL", name, detail)
  if !ok { failed += 1 }
}

@MainActor func snapshot(_ name: String) async {
  guard let image = try? await web.takeSnapshot(configuration: nil), let tiff = image.tiffRepresentation,
        let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) else { return print("snapshot failed:", name) }
  try? png.write(to: out.appendingPathComponent(name))
}

// The same tries on the real page and on a bare page: a fetch and an <img> to the local listener.
let leakTries = """
  const fetchTry = await fetch(sink + '/fetch', { mode: 'no-cors', cache: 'no-store' }).then(() => 'LEAKED', () => 'blocked');
  const imgTry = await new Promise((done) => { const i = new Image(); i.onload = () => done('LEAKED'); i.onerror = () => done('blocked'); i.src = sink + '/img.png'; });
  """

let shown = "(id) => !document.getElementById(id).hidden"

Task { @MainActor in
  guard await until("document.getElementById('pick') && !document.getElementById('pick').disabled", seconds: 20) else {
    report("준비", false, "첫 화면이 준비되지 않음")
    exit(1)
  }
  try? await Task.sleep(for: .milliseconds(600))
  await snapshot("1-home.png")
  report("⑦ Safari 웹 속성 보기 꺼짐", !web.isInspectable, "isInspectable=\(web.isInspectable)")

  // ① every sample reaches the result screen, dropped on the window like a file from Finder
  var reached = 0, electric = false
  for photo in photos {
    _ = await js("if ((\(shown))('result')) document.getElementById('b-clear').click();")
    _ = await until("document.getElementById('result').hidden", seconds: 5)
    shell.open(photo: photo)
    let done = await until("(\(shown))('result') || (\(shown))('loading-error')", seconds: 30)
    let state = done ? (await js("return (\(shown))('result') ? 'result' : 'error';") as? String ?? "?") : "timeout"
    print("  \(photo.lastPathComponent): \(state) \(await js("return JSON.stringify(window.__od);") as? String ?? "")")
    if state == "result" { reached += 1 }
    guard photo.lastPathComponent == "1-electric.png" && state == "result" else { continue }
    electric = true
    // ④ the electricity bill: amount, deadline and the 고객센터 number (not the 고객번호 next to it), each vouched
    try? await Task.sleep(for: .milliseconds(800))
    let e = await json("""
      const t = (id) => (document.getElementById(id)?.innerText || '').replace(/\\s+/g, ' ');
      return JSON.stringify({
        amount: t('tile-amount').includes('58,320원') && t('tile-amount').includes('원문과 일치'),
        due: t('tile-due').includes('2027년 3월 10일') && t('tile-due').includes('원문과 일치'),
        phone: document.getElementById('b-call').getAttribute('href') === 'tel:16000000' && t('row-phone').includes('원문에서 확인'),
      });
      """)
    report("④ 전기요금 금액·기한·문의 전화", e["amount"] as? Bool == true && e["due"] as? Bool == true && e["phone"] as? Bool == true, e)
    await snapshot("2-electric-result.png")
  }
  if !electric { report("④ 전기요금 금액·기한·문의 전화", false, "전기요금 결과 화면 없음") }
  report("① 결과 화면 도달", reached == photos.count, "\(reached)/\(photos.count)")

  // ③ on the real page (served with the CSP): both tries blocked, and the CSP itself saw them
  let page = await json("""
    const violations = [];
    document.addEventListener('securitypolicyviolation', (e) => violations.push(e.effectiveDirective));
    \(leakTries)
    await new Promise((r) => setTimeout(r, 300));
    const names = performance.getEntries().map((e) => e.name).filter((n) => /^[a-z][a-z0-9+.-]*:/i.test(n));
    const status = (p) => fetch('onsori://app' + p, { cache: 'no-store' }).then((r) => r.status, () => 'failed');
    return JSON.stringify({ fetchTry, imgTry, violations: violations.length, loaded: names.length,
      outside: names.filter((n) => !/^(onsori:|blob:|data:)/.test(n)).length,
      plain: await status('/../../etc/hosts'), encoded: await status('/' + '..%2f'.repeat(16) + 'etc%2fhosts') });
    """)
  report("③ 밖으로 가는 fetch·<img> 막힘 (실제 화면)", page["fetchTry"] as? String == "blocked" && page["imgTry"] as? String == "blocked",
         "fetch=\(page["fetchTry"] ?? "?") img=\(page["imgTry"] ?? "?")")
  report("③-CSP 보안 정책이 직접 막음", (page["violations"] as? Int ?? 0) >= 2, "위반 보고 \(page["violations"] ?? "?")건")
  report("② 페이지가 불러온 주소가 전부 onsori://", page["outside"] as? Int == 0, "전체 \(page["loaded"] ?? "?")건 중 밖 \(page["outside"] ?? "?")건")
  report("⑤ 폴더 밖 경로 404", page["plain"] as? Int == 404 && page["encoded"] as? Int == 404,
         "../../etc/hosts=\(page["plain"] ?? "?") ..%2f×16 etc/hosts=\(page["encoded"] ?? "?")")

  // a second look at one line: the amount line of the electricity bill, read alone
  let again = await json("""
    const blob = await (await fetch('samples/1-electric.png')).blob();
    const image = await new Promise((done) => { const r = new FileReader(); r.onload = () => done(String(r.result).split(',')[1]); r.readAsDataURL(blob); });
    const read = (body) => window.webkit.messageHandlers.read.postMessage(body);
    const whole = await read({ image });
    const line = whole.lines.find((l) => l.text.includes('58,320'));
    if (!line) return JSON.stringify({ found: false });
    const xs = line.c.map((p) => p[0]), ys = line.c.map((p) => p[1]), x = Math.min(...xs) - 8, y = Math.min(...ys) - 8;
    const part = await read({ image, region: [x, y, Math.max(...xs) - x + 8, Math.max(...ys) - y + 8] });
    return JSON.stringify({ found: true, whole: whole.lines.length, part: part.lines.length, same: part.lines.some((l) => l.text.includes('58,320')) });
    """)
  report("다시 읽기(영역) 한 줄만 읽고 같은 금액", again["same"] as? Bool == true && (again["part"] as? Int ?? 99) <= 3,
         "전체 \(again["whole"] ?? "?")줄 → 영역 \(again["part"] ?? "?")줄")

  // ③-rules on a bare page with no CSP: only the block rules stand between the page and the listener
  web.loadHTMLString("<!doctype html><meta charset=utf-8><title>probe</title>", baseURL: URL(string: "onsori://app/probe")!)
  _ = await until("location.pathname === '/probe' && document.readyState === 'complete'", seconds: 5)
  let bare = await json("\(leakTries)\nreturn JSON.stringify({ fetchTry, imgTry });")
  report("③-규칙 CSP 없는 화면에서도 막힘", bare["fetchTry"] as? String == "blocked" && bare["imgTry"] as? String == "blocked",
         "fetch=\(bare["fetchTry"] ?? "?") img=\(bare["imgTry"] ?? "?")")

  // ⑥ the navigation policy alone: an address the block rules do not cover (another onsori host) is never opened
  _ = await js("location.href = 'onsori://elsewhere/x'; return true;")
  try? await Task.sleep(for: .seconds(1))
  let host = await js("return location.host;") as? String ?? "?"
  report("⑥ onsori://app 밖 주소는 열리지 않음", host == "app", "지금 화면의 주소: \(host)")

  exit(failed == 0 ? 0 : 1)
}
DispatchQueue.main.asyncAfter(deadline: .now() + 300) { print("FAIL 시간 초과"); exit(3) }
NSApplication.shared.run()
