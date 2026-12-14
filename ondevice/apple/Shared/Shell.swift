// The native shell shared by the Mac and iPhone apps. It serves the bundled web files at onsori://app/, injects
// bridge.js before the page, and keeps every request inside the app: block rules, the web's CSP, a navigation policy.
// Nothing of the paper is logged here.
import Foundation
import WebKit
#if os(iOS)
import QuickLook
import UIKit
#else
import AppKit
#endif

/// Serves the files under `root` at onsori://app/<path>. Anything that resolves outside `root` is a 404.
final class Files: NSObject, WKURLSchemeHandler {
  let root: URL
  // Same headers as vercel.json: the page runs under the policy it has on the web (connect-src 'self' and the rest).
  static let headers = [
    "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(self), microphone=(), geolocation=()",
    "Cache-Control": "no-store",
  ]
  static let types = ["html": "text/html; charset=utf-8", "js": "text/javascript; charset=utf-8", "css": "text/css; charset=utf-8",
                      "json": "application/json", "png": "image/png", "jpg": "image/jpeg", "svg": "image/svg+xml"]

  init(root: URL) { self.root = root.standardizedFileURL }

  func file(for url: URL) -> URL? {
    let path = url.path(percentEncoded: false)
    let file = root.appendingPathComponent(path.isEmpty || path == "/" ? "index.html" : String(path.dropFirst())).standardizedFileURL
    // why: a decoded "..%2f" survives URL parsing and would otherwise climb out of the web folder
    return url.host == "app" && file.path.hasPrefix(root.path + "/") ? file : nil
  }

  func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
    let url = task.request.url!
    guard let file = file(for: url), let data = try? Data(contentsOf: file) else {
      task.didReceive(HTTPURLResponse(url: url, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "text/plain"])!)
      task.didReceive(Data())
      task.didFinish()
      return
    }
    var headers = Files.headers
    headers["Content-Type"] = Files.types[file.pathExtension] ?? "application/octet-stream"
    headers["Content-Length"] = "\(data.count)"
    task.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers)!)
    task.didReceive(data)
    task.didFinish()
  }

  func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

/// Web view settings, the bridge, and every way out of the page (navigation, camera, downloads, file panel).
final class Shell: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
  static let home = URL(string: "onsori://app/")!
  // http, https, ws and wss of any kind are blocked before they leave: the app has no network code at all
  static let blockRules = """
    [{"trigger": {"url-filter": "^https?://"}, "action": {"type": "block"}},
     {"trigger": {"url-filter": "^wss?://"}, "action": {"type": "block"}}]
    """
  let config = WKWebViewConfiguration()
  private let files: Files
  private let reader = Reader()
  private let model = Model()
  private let downloads = FileManager.default.temporaryDirectory.appendingPathComponent("onsori-calendar", isDirectory: true)
  private var calendarFile: URL { downloads.appendingPathComponent("reminder.ics") } // the page's only download
  private weak var web: WKWebView?
  private var guarded = false // the block rules are in place
  #if os(macOS)
  private var dropped: URL?
  #endif

  /// root: the staged web folder (public/ on top, the brain under _od/). store: .default() keeps the reader's settings.
  init(root: URL, store: WKWebsiteDataStore = .default()) {
    files = Files(root: root)
    super.init()
    try? FileManager.default.removeItem(at: downloads) // a calendar file left from an earlier run
    config.websiteDataStore = store
    config.setURLSchemeHandler(files, forURLScheme: "onsori")
    config.mediaTypesRequiringUserActionForPlayback = []
    #if os(iOS)
    config.allowsInlineMediaPlayback = true // the camera preview stays in the page instead of going full screen
    #endif
    let scripts = config.userContentController
    scripts.addScriptMessageHandler(reader, contentWorld: .page, name: "read")
    scripts.addScriptMessageHandler(model, contentWorld: .page, name: "llm")
    if let bridge = try? String(contentsOf: files.root.appendingPathComponent("_od/bridge.js"), encoding: .utf8) {
      scripts.addUserScript(WKUserScript(source: bridge, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }
  }

  func start(_ web: WKWebView) {
    self.web = web
    web.navigationDelegate = self
    web.uiDelegate = self
    web.allowsBackForwardNavigationGestures = true
    // why: the phone a reader uses runs whatever Xcode built, Debug included; inspection is an explicit opt-in flag
    #if ONSORI_INSPECT
    web.isInspectable = true
    #else
    web.isInspectable = false
    #endif
    WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "onsori-no-network", encodedContentRuleList: Shell.blockRules) { list, _ in
      // fail closed: without the block rules the page is never loaded, and the screen says so
      guard let list else {
        NSLog("onsori: block rules did not compile, page not loaded")
        web.loadHTMLString("<!doctype html><meta charset=utf-8><h1>앱을 시작하지 못했어요. 앱을 닫았다가 다시 열어 주세요.</h1>", baseURL: Shell.home)
        return
      }
      self.config.userContentController.add(list)
      self.guarded = true
      web.load(URLRequest(url: Shell.home))
    }
  }

  // iOS ends the page's process in the background under memory pressure: start the page again instead of a blank screen
  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    if guarded { webView.load(URLRequest(url: Shell.home)) }
  }

  /// The calendar file holds the deadline and amount: removed when the app quits (Mac) or its preview closes (iPhone).
  /// A file left by an app that was killed is removed at the next start (init).
  func clearDownloads() {
    try? FileManager.default.removeItem(at: downloads)
  }

  // Only our own pages open inside; tel: goes to the phone app; everything else is refused.
  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
    guard let url = action.request.url else { return decisionHandler(.cancel) }
    if action.shouldPerformDownload && url.absoluteString.hasPrefix("blob:onsori://app/") { return decisionHandler(.download) }
    if url.scheme == "onsori" && url.host == "app" { return decisionHandler(.allow) }
    if url.scheme == "tel" { openOutside(url) }
    decisionHandler(.cancel)
  }

  // The camera for our page only; the page never asks for the microphone.
  func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo,
               type: WKMediaCaptureType, decisionHandler: @escaping @MainActor (WKPermissionDecision) -> Void) {
    decisionHandler(origin.protocol == "onsori" && origin.host == "app" && type == .camera ? .grant : .deny)
  }

  // The calendar file (일정 등록) is a blob download: written to a temporary folder, handed over, then removed.
  func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
    download.delegate = self
  }

  func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
                completionHandler: @escaping @MainActor (URL?) -> Void) {
    try? FileManager.default.removeItem(at: downloads)
    try? FileManager.default.createDirectory(at: downloads, withIntermediateDirectories: true)
    completionHandler(calendarFile)
  }

  func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
    clearDownloads()
  }

  func downloadDidFinish(_ download: WKDownload) {
    #if os(iOS)
    // why: the share sheet offers no Calendar for an .ics file; Quick Look shows the event with 캘린더에 추가
    var top = web?.window?.rootViewController
    while let shown = top?.presentedViewController { top = shown }
    if let open = top as? QLPreviewController { return open.reloadData() } // a second tap before the first one showed
    guard let top else { return clearDownloads() }
    let preview = QLPreviewController()
    preview.dataSource = self
    preview.delegate = self
    top.present(preview, animated: true)
    #else
    // Calendar imports it from the file, so it stays until the next download or until the app quits
    NSWorkspace.shared.open(calendarFile)
    #endif
  }

  private func openOutside(_ url: URL) {
    #if os(iOS)
    UIApplication.shared.open(url)
    #else
    NSWorkspace.shared.open(url)
    #endif
  }

  #if os(macOS)
  /// A photo dropped on the window goes the album's way: the page's 앨범에서 고르기 asks for a file and is given this one.
  func open(photo url: URL) {
    dropped = url
    // the page asks for the file while this script runs, so by its reply the drop is used or not wanted (not ready,
    // consent screen): either way it must not answer a later 앨범에서 고르기
    web?.evaluateJavaScript("document.getElementById('pick')?.click()") { _, _ in self.dropped = nil }
  }

  // The Mac has no photo picker of its own for <input type=file>: a file panel for images, or the dropped photo.
  func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo,
               completionHandler: @escaping @MainActor ([URL]?) -> Void) {
    if let url = dropped {
      dropped = nil
      return completionHandler([url])
    }
    guard let window = webView.window else { return completionHandler(nil) }
    let panel = NSOpenPanel()
    panel.allowedContentTypes = [.image]
    panel.allowsMultipleSelection = false
    panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.urls : nil) }
  }
  #endif
}

#if os(iOS)
/// The calendar file in Quick Look; removed when the preview closes.
extension Shell: QLPreviewControllerDataSource, QLPreviewControllerDelegate {
  func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }
  func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem {
    calendarFile as NSURL
  }
  func previewControllerDidDismiss(_ controller: QLPreviewController) { clearDownloads() }
}
#endif
