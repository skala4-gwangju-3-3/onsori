// The iPhone app on the simulator, driven the way a screen reader user drives it: every tap finds its target by its
// accessibility name inside the web view, never by position. Only the made-up samples are read.
import XCTest

final class OnsoriUITests: XCTestCase {
  private let app = XCUIApplication()
  private var web: XCUIElement { app.webViews.firstMatch }

  override func setUp() {
    continueAfterFailure = false
    app.launch()
    // the buttons come disabled in the HTML and are switched on by the last lines of app.js
    expectation(for: NSPredicate(format: "isEnabled == true"), evaluatedWith: web.buttons["사진 찍기"])
    waitForExpectations(timeout: 30)
  }

  func testHome() {
    XCTAssertTrue(web.buttons["앨범에서 고르기"].isEnabled)
    XCTAssertTrue(web.buttons["설정: 글자 크기, 화면 색, 소리"].exists)
    XCTAssertTrue(web.staticTexts["사진은 이 휴대폰 안에서만 읽어요. 밖으로 보내지 않아요."].firstMatch.exists)
    XCTAssertEqual(texts(containing: "Anthropic").count, 0, "the web version's words about sending the photo are shown")
    assertEverythingNamed()
    keep("1-home")
  }

  func testElectricBill() {
    read("전기요금", until: web.links["전화하기"])
    for text in ["58,320원", "2027년", "3월 10일", "1600-0000", "원문에서 확인"] {
      XCTAssertTrue(web.staticTexts[text].firstMatch.exists, "missing: \(text)")
    }
    XCTAssertEqual(texts(containing: "원문과 일치").count, 2, "the due date and the amount are each checked against the paper")
    assertClearOfHomeBar(web.buttons["멈추기"])
    assertEverythingNamed()
    keep("2-electric-result")
  }

  func testScamWarning() {
    read("등기 문자", until: web.staticTexts["사기일 수 있어요"])
    for call in ["112 경찰 신고·지급정지", "1394 피싱 신고·상담", "118 스미싱 상담"] {
      XCTAssertTrue(web.links[call].exists, "missing: \(call)")
    }
    XCTAssertFalse(web.links["전화하기"].exists, "a scam's own number must not be offered")
    assertEverythingNamed()
    keep("3-scam-warning")
  }

  func testRetake() {
    read("흐린 사진", until: web.staticTexts["다시 찍어 주세요"])
    web.buttons["새로 찍기"].firstMatch.tap()
    XCTAssertTrue(web.buttons["지금 찍기"].waitForExistence(timeout: 10), "새로 찍기 did not open the camera")
    assertClearOfHomeBar(web.buttons["취소"].firstMatch)
    assertEverythingNamed()
    keep("4-retake-camera")
    web.buttons["취소"].firstMatch.tap()
    XCTAssertTrue(web.staticTexts["다시 찍어 주세요"].waitForExistence(timeout: 10), "취소 lost the result")
    web.buttons["결과 지우기"].tap()
    XCTAssertTrue(web.buttons["사진 찍기"].waitForExistence(timeout: 10))
    XCTAssertFalse(web.staticTexts["다시 찍어 주세요"].exists, "결과 지우기 left the result")
  }

  // 일정 등록 opens the file in Quick Look (the event and 캘린더에 추가 are drawn out of this process: the screenshot
  // shows what this test cannot read); closing it gives the page back.
  func testCalendarFile() throws {
    try XCTSkipIf(Date() > ISO8601DateFormatter().date(from: "2027-03-10T15:00:00Z")!, "the sample's due date has passed: no 일정 등록")
    read("전기요금", until: web.buttons["일정 등록"])
    web.buttons["일정 등록"].tap()
    let close = app.buttons["QLOverlayDoneButtonAccessibilityIdentifier"] // Quick Look's own 닫기
    XCTAssertTrue(close.waitForExistence(timeout: 10), "no Quick Look preview")
    sleep(1) // the preview finishes sliding in
    keep("5-calendar-preview")
    close.tap()
    expectation(for: NSPredicate(format: "isHittable == true"), evaluatedWith: web.buttons["일정 등록"])
    waitForExpectations(timeout: 10)
  }

  // The strips by the clock and the home bar take the page's colour, whichever the phone's own setting: no white bands
  // on a dark page for an eye that glare hurts, no black ones on a light page.
  func testThemeReachesTheEdges() {
    web.buttons["설정: 글자 크기, 화면 색, 소리"].tap()
    let dark = theme("어둡게")
    keep("6-dark-theme")
    let light = theme("밝게")
    theme("자동") // the choice is kept across launches
    XCTAssertLessThan(brightness(dark, row: 0.01), 80, "a light band by the clock on a dark page")
    XCTAssertLessThan(brightness(dark, row: 0.99), 80, "a light band by the home bar on a dark page")
    XCTAssertGreaterThan(brightness(light, row: 0.01), 175, "a dark band by the clock on a light page")
    XCTAssertGreaterThan(brightness(light, row: 0.99), 175, "a dark band by the home bar on a light page")
  }

  // A made-up sample from the first screen, read on the device, until the result shows `sign`.
  private func read(_ sample: String, until sign: XCUIElement) {
    web.buttons[sample].tap()
    XCTAssertTrue(sign.waitForExistence(timeout: 60), "\(sample): no result")
  }

  // Picks a 화면 색 on the settings screen and returns the screen once the page has repainted.
  @discardableResult private func theme(_ name: String) -> UIImage {
    web.descendants(matching: .any)[name].firstMatch.tap()
    sleep(1)
    return app.screenshot().image
  }

  // The bottom 34 points belong to the home bar: a swipe there leaves the app, a tap is easily lost.
  private func assertClearOfHomeBar(_ control: XCUIElement) {
    XCTAssertLessThanOrEqual(control.frame.maxY, app.frame.maxY - 34, "\(control.label) sits on the home bar")
  }

  private func texts(containing words: String) -> XCUIElementQuery {
    web.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", words))
  }

  // A control with no name is one a screen reader user cannot find: none on any screen.
  private func assertEverythingNamed() {
    let kinds = [XCUIElement.ElementType.button, .link, .switch, .textField].map(\.rawValue)
    let unnamed = web.descendants(matching: .any).matching(NSPredicate(format: "elementType IN %@ AND label == ''", kinds))
    XCTAssertEqual(unnamed.count, 0, "controls without a name: \(unnamed.debugDescription)")
  }

  // 0 (black) to 255 (white) near the left edge, at a row given as a fraction of the height from the top.
  private func brightness(_ image: UIImage, row: CGFloat) -> Int {
    let cg = image.cgImage!, w = CGFloat(cg.width), h = CGFloat(cg.height)
    let one = CGContext(data: nil, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                        space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    one.draw(cg, in: CGRect(x: -w * 0.04, y: -h * (1 - row), width: w, height: h))
    let px = one.data!.assumingMemoryBound(to: UInt8.self)
    return (Int(px[0]) + Int(px[1]) + Int(px[2])) / 3
  }

  private func keep(_ name: String) {
    let shot = XCTAttachment(screenshot: app.screenshot())
    shot.name = name
    shot.lifetime = .keepAlways
    add(shot)
  }
}
